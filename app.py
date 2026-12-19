"""Flask application entry point and external-service wiring."""

import atexit
import base64
import hashlib
import io
import json
import mimetypes
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from flask import Flask, abort, jsonify, request, send_file, send_from_directory
from werkzeug.exceptions import HTTPException

from tools import settings
from tools.cards import CardService, create_blueprint as cards_blueprint
from tools.health import create_blueprint as health_blueprint
from tools.ai import AIError, create_blueprint as ai_blueprint
from tools.web import bp as web_blueprint
from tools.questions import QuestionService, create_blueprint as questions_blueprint

app = Flask(__name__)
# Limit request bodies so an accidental/hostile huge payload cannot
# consume unbounded memory or temporary disk space. Adjust via environment.
try:
    app.config["MAX_CONTENT_LENGTH"] = max(1, int(os.environ.get("MAX_UPLOAD_MB", "32"))) * 1024 * 1024
except ValueError:
    app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024

if bool(settings.GH_TOKEN) != bool(settings.GH_REPO):
    print("[config] set BOTH GITHUB_TOKEN and DATA_REPO to enable GitHub storage", flush=True)

LOC = {"q": settings.QDIR, "f": settings.FDIR}
GHP = {"q": settings.GH_PATH, "f": settings.GH_FC}
cache = {}        # (kind, name) -> [text, sha]
dirty = set()     # keys changed but not yet committed to GitHub
lock = threading.RLock()
fetch_lock = threading.Lock()  # guards cache reads/writes during parallel prefetch


# ---------------- storage ----------------
def _retry_delay(header, attempt):
    if header:
        try:
            return min(60, max(1, int(header)))
        except (TypeError, ValueError):
            pass
    return min(30, (attempt + 1) * 2)


def gh_req(method, path, body=None, query=""):
    url = f"https://api.github.com/repos/{settings.GH_REPO}/contents/{path}{query}"
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Authorization": f"Bearer {settings.GH_TOKEN}",
               "Accept": "application/vnd.github+json",
               "User-Agent": "practice-hub", "Content-Type": "application/json"}
    # Only reads are retried: retrying a write after an ambiguous failure
    # could create a duplicate commit.  403 is retried only when GitHub
    # explicitly asks us to back off (secondary rate limit).
    attempts = 3 if method == "GET" else 1
    for attempt in range(attempts):
        req = urllib.request.Request(url, method=method, data=data, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            retryable = error.code in (429, 500, 502, 503, 504) or (
                error.code == 403 and error.headers.get("Retry-After"))
            if not retryable or attempt == attempts - 1:
                raise
            delay = _retry_delay(error.headers.get("Retry-After"), attempt)
            print(f"[gh] {method} {path} HTTP {error.code}, retry in {delay}s", flush=True)
            time.sleep(delay)
        except (urllib.error.URLError, OSError) as error:
            if attempt == attempts - 1:
                raise
            delay = min(30, (attempt + 1) * 2)
            print(f"[gh] {method} {path} {error}, retry in {delay}s", flush=True)
            time.sleep(delay)


def gh_fetch(kind, name):
    try:
        result = gh_req("GET", f"{GHP[kind]}/{name}", query=f"?ref={settings.GH_BRANCH}")
        value = [base64.b64decode(result["content"]).decode("utf-8"), result["sha"]]
    except urllib.error.HTTPError as error:
        if error.code != 404 or kind != "f":
            raise
        value = ["", None]
    with fetch_lock:
        cache[(kind, name)] = value
    return value


def gh_commit(key):
    kind, name = key
    path = f"{GHP[kind]}/{name}"
    for attempt in range(2):
        text, sha = cache[key]
        body = {"message": f"update {name}",
                "content": base64.b64encode(text.encode("utf-8")).decode(),
                "branch": settings.GH_BRANCH}
        if sha:
            body["sha"] = sha
        try:
            result = gh_req("PUT", path, body)
            cache[key][1] = result["content"]["sha"]
            return
        except urllib.error.HTTPError as error:
            if error.code in (409, 422) and attempt == 0:
                try:
                    cache[key][1] = gh_req("GET", path, query=f"?ref={settings.GH_BRANCH}")["sha"]
                except urllib.error.HTTPError as fetch_error:
                    if fetch_error.code != 404:
                        raise
                    cache[key][1] = None
                continue
            raise


def flush():
    """Commit all pending files to GitHub (one commit per changed file)."""
    with lock:
        for key in list(dirty):
            try:
                gh_commit(key)
                dirty.discard(key)
            except Exception as error:
                print(f"[sync] {key} failed: {error}", flush=True)
        return len(dirty)


def sync_loop():
    while True:
        time.sleep(settings.SYNC_SECS)
        flush()


def load(kind, name):
    if settings.GH:
        with fetch_lock:
            value = cache.get((kind, name))
        if value is None:
            gh_fetch(kind, name)
            with fetch_lock:
                value = cache.get((kind, name))
        return value[0] if value else ""
    try:
        with open(os.path.join(LOC[kind], name), encoding="utf-8") as source:
            return source.read()
    except FileNotFoundError:
        return ""


def prefetch(kind, names, workers=8):
    """Download several stored files concurrently.

    GitHub-backed question files are fetched one API call at a time.  The
    question index needs every file, so on a cold process a sequential fetch
    of a few hundred files can exceed the app server's request timeout.
    Prefetching in a small thread pool keeps that first index fast.  Failures
    are logged and skipped; callers fall back to fetching on demand.
    """
    names = [name for name in names if name]
    if not names or not settings.GH:
        return
    workers = max(1, min(workers, len(names)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(load, kind, name) for name in names]
        for future in futures:
            try:
                future.result()
            except Exception as error:
                print(f"[prefetch] {kind} failed: {error}", flush=True)


def save(kind, name, text):
    if settings.GH:
        if (kind, name) not in cache:
            gh_fetch(kind, name)
        cache[(kind, name)][0] = text
        dirty.add((kind, name))
        return
    os.makedirs(LOC[kind], exist_ok=True)
    path = os.path.join(LOC[kind], name)
    with open(path + ".tmp", "w", encoding="utf-8", newline="\n") as target:
        target.write(text)
    os.replace(path + ".tmp", path)


def list_question_names():
    if settings.GH:
        items = gh_req("GET", settings.GH_PATH, query=f"?ref={settings.GH_BRANCH}")
        return [item["name"] for item in items if item["type"] == "file"]
    os.makedirs(settings.QDIR, exist_ok=True)
    return os.listdir(settings.QDIR)


def reload_storage():
    with lock:
        for key in list(cache):
            if key not in dirty:
                del cache[key]


if settings.GH:
    threading.Thread(target=sync_loop, daemon=True).start()
    atexit.register(flush)


# ---------------- services ----------------
questions = QuestionService(
    load=lambda name: load("q", name),
    save=lambda name, text: save("q", name, text),
    list_names=list_question_names,
    lock=lock,
    cache_names=settings.GH,
)
cards = CardService(
    load=lambda name: load("f", name),
    save=lambda name, text: save("f", name, text),
    lock=lock,
    subjects=settings.FC_SUBJECTS,
    default_subject=settings.FC_DEFAULT_SUBJECT,
    legacy_filename=settings.FC_LEGACY_FILE,
)


# ---------------- web and errors ----------------
@app.errorhandler(AIError)
def on_ai_error(error):
    return jsonify(error=str(error)), error.code


@app.errorhandler(Exception)
def on_error(error):
    if isinstance(error, HTTPException):
        if error.code == 413:
            limit_mb = max(1, int(app.config["MAX_CONTENT_LENGTH"] / (1024 * 1024)))
            return jsonify(error=f"Upload too large. Maximum request size is {limit_mb} MB."), 413
        # API clients always receive JSON, including framework-generated 404/405
        # responses, so the frontend never tries to parse an HTML error page.
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error
    print(f"[error] {request.path}: {error!r}", flush=True)
    return jsonify(error=str(error)), 500


@app.get("/api/fonts")
def list_fonts():
    """List custom TTF fonts available from the root ``fonts/`` directory."""
    font_dir = os.path.join(settings.BASE, "fonts")
    try:
        filenames = sorted(name for name in os.listdir(font_dir)
                           if os.path.isfile(os.path.join(font_dir, name))
                           and name.lower().endswith(".ttf"))
    except FileNotFoundError:
        filenames = []
    return jsonify([{
        "filename": name,
        "name": os.path.splitext(name)[0],
        "family": "MATCustom_" + hashlib.sha256(name.encode("utf-8")).hexdigest()[:16],
        "url": "/fonts/" + urllib.parse.quote(name, safe=""),
    } for name in filenames])


@app.get("/fonts/<path:filename>")
def serve_custom_font(filename):
    if "\\" in filename or "/" in filename or not filename.lower().endswith(".ttf"):
        abort(404)
    font_dir = os.path.join(settings.BASE, "fonts")
    return send_from_directory(font_dir, filename, mimetype="font/ttf", conditional=True, max_age=3600)


@app.get("/images/<path:filename>")
def legacy_image(filename):
    """Serve legacy Markdown image links such as images/Medical_Final.../q1.png.

    Images may live in the app's local images/ tree or in the configured data
    repository's data branch. Restrict to raster formats and the images path.
    """
    parts = filename.split("/")
    if (not filename or "\\" in filename or any(part in {"", ".", ".."} for part in parts)
            or os.path.splitext(filename)[1].lower() not in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"}):
        abort(404)

    for root in (os.path.join(settings.BASE, "images"), os.path.join(settings.QDIR, "images")):
        path = os.path.join(root, *parts)
        if os.path.isfile(path):
            return send_from_directory(root, filename, conditional=True, max_age=3600)

    if settings.GH:
        candidates = [f"images/{filename}"]
        if settings.GH_PATH:
            candidates.append(f"{settings.GH_PATH}/images/{filename}")
        for content_path in candidates:
            escaped = "/".join(urllib.parse.quote(part, safe="") for part in content_path.split("/"))
            url = (f"https://api.github.com/repos/{settings.GH_REPO}/contents/{escaped}"
                   f"?ref={urllib.parse.quote(settings.GH_BRANCH, safe='')}")
            req = urllib.request.Request(url, headers={
                "Authorization": f"Bearer {settings.GH_TOKEN}",
                "Accept": "application/vnd.github.raw+json",
                "User-Agent": "practice-hub",
            })
            try:
                with urllib.request.urlopen(req, timeout=20) as response:
                    data = response.read(16 * 1024 * 1024 + 1)
                    if len(data) > 16 * 1024 * 1024:
                        return jsonify(error="Image is too large (max 16 MB)."), 413
                    mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
                    return send_file(io.BytesIO(data), mimetype=mime, download_name=os.path.basename(filename),
                                     conditional=True, max_age=3600)
            except urllib.error.HTTPError as error:
                if error.code == 404:
                    continue
                app.logger.warning("Image fetch failed for %s: HTTP %s", content_path, error.code)
                abort(502)
            except (urllib.error.URLError, OSError) as error:
                app.logger.warning("Image fetch failed for %s: %s", content_path, error)
                abort(502)
    abort(404)


def save_new_question_file(name, text):
    """Create a file without replacing existing progress, then invalidate the index."""
    with lock:
        if settings.GH:
            if ("q", name) in dirty:
                raise FileExistsError(name)
            body = {"message": f"add question file {name}",
                    "content": base64.b64encode(text.encode("utf-8")).decode(),
                    "branch": settings.GH_BRANCH}
            try:
                result = gh_req("PUT", f"{GHP['q']}/{name}", body)
            except urllib.error.HTTPError as error:
                if error.code in (409, 422):
                    # Verify that a conflict really is an existing file.
                    try:
                        gh_req("GET", f"{GHP['q']}/{name}", query=f"?ref={settings.GH_BRANCH}")
                    except urllib.error.HTTPError as lookup_error:
                        if lookup_error.code != 404:
                            raise
                    else:
                        raise FileExistsError(name) from error
                raise
            cache[("q", name)] = [text, result["content"]["sha"]]
            location = f"GitHub {settings.GH_BRANCH}/{settings.GH_PATH}"
        else:
            os.makedirs(settings.QDIR, exist_ok=True)
            with open(os.path.join(settings.QDIR, name), "x", encoding="utf-8", newline="\n") as target:
                target.write(text)
            location = "local questions folder"
        questions.clear_caches()
        return location


app.register_blueprint(web_blueprint)
app.register_blueprint(ai_blueprint(questions, lock))
app.register_blueprint(questions_blueprint(
    questions, save_new_question_file, warm=lambda names: prefetch("q", names)))
app.register_blueprint(cards_blueprint(cards))
app.register_blueprint(health_blueprint(
    github_enabled=settings.GH,
    repo=settings.GH_REPO,
    branch=settings.GH_BRANCH,
    path=settings.GH_PATH,
    token_set=bool(settings.GH_TOKEN),
    pr_token=settings.GH_TOKEN,
    sync_secs=settings.SYNC_SECS,
    gemini_env=lambda: bool(os.environ.get("GEMINI_API_KEY")),
    gemini_model=settings.GEM_MODEL,
    pending=lambda: len(dirty),
    ignored_files=lambda: questions.legacy_names,
    flush=flush,
    reload_caches=questions.clear_caches,
    reload_storage=reload_storage,
))


if __name__ == "__main__":
    if not settings.GH:
        os.makedirs(settings.QDIR, exist_ok=True)
        os.makedirs(settings.FDIR, exist_ok=True)
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0" if os.environ.get("PORT") else "127.0.0.1", port=port, debug=False)
