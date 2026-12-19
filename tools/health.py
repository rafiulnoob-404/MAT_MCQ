"""Health, cache reload and storage synchronization routes."""

import json
import threading
import time
import urllib.error
import urllib.request

from flask import Blueprint, jsonify

try:
    import psutil
except ImportError:
    psutil = None

PR_TTL = 60          # seconds an open-PR answer is cached
PR_TIMEOUT = 10      # seconds for the GitHub API request
PR_LIMIT = 100       # enough to count open PRs on a study repo


def _pr_get(url, token, opener):
    """Fetch one GitHub API URL and return (parsed JSON, error text)."""
    headers = {"Accept": "application/vnd.github+json",
               "User-Agent": "practice-hub"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with opener(req, timeout=PR_TIMEOUT) as response:
            data = json.load(response)
    except urllib.error.HTTPError as error:
        return None, f"GitHub API returned HTTP {error.code}"
    except (urllib.error.URLError, OSError, ValueError):
        return None, "GitHub API unreachable"
    if not isinstance(data, list):
        return None, "Unexpected GitHub API response"
    return data, ""


def fetch_open_prs(repo, token="", opener=urllib.request.urlopen):
    """Return (open PRs list, error text) for ``repo`` from the GitHub API."""
    url = (f"https://api.github.com/repos/{repo}/pulls"
           f"?state=open&per_page={PR_LIMIT}")
    data, error = _pr_get(url, token, opener)
    if error:
        return [], error
    prs = []
    for item in data:
        if not isinstance(item, dict) or not isinstance(item.get("number"), int):
            continue
        prs.append({"number": item["number"],
                    "title": str(item.get("title") or ""),
                    "url": str(item.get("html_url") or ""),
                    "user": str((item.get("user") or {}).get("login") or ""),
                    "branch": str((item.get("head") or {}).get("ref") or ""),
                    "draft": bool(item.get("draft")),
                    "created_at": str(item.get("created_at") or "")})
    return prs, ""


def fetch_merged_prs(repo, token="", opener=urllib.request.urlopen, limit=5):
    """Return (recently merged PRs list, error text), newest merge first."""
    url = (f"https://api.github.com/repos/{repo}/pulls"
           f"?state=closed&sort=updated&direction=desc&per_page={PR_LIMIT}")
    data, error = _pr_get(url, token, opener)
    if error:
        return [], error
    merged = []
    for item in data:
        if not isinstance(item, dict) or not isinstance(item.get("number"), int):
            continue
        merged_at = item.get("merged_at")
        if not merged_at:
            continue
        merged.append({"number": item["number"],
                       "title": str(item.get("title") or ""),
                       "url": str(item.get("html_url") or ""),
                       "user": str((item.get("user") or {}).get("login") or ""),
                       "branch": str((item.get("head") or {}).get("ref") or ""),
                       "merged_at": str(merged_at)})
    merged.sort(key=lambda pr: pr["merged_at"], reverse=True)
    return merged[:limit], ""


def create_blueprint(*, github_enabled, repo, branch, path, token_set, sync_secs,
                     gemini_env, gemini_model, pending, ignored_files,
                     flush, reload_caches, reload_storage, pr_token="",
                     pr_fetcher=fetch_open_prs, merged_fetcher=fetch_merged_prs):
    bp = Blueprint("health", __name__)
    pr_cache = {"at": 0.0, "data": None}
    pr_lock = threading.Lock()

    @bp.get("/healthz")
    def healthz():
        return "ok", 200

    @bp.post("/api/reload")
    def reload_cache():
        flush()
        reload_storage()
        reload_caches()
        return jsonify(ok=True)

    @bp.post("/api/sync")
    def sync_now():
        return jsonify(ok=True, pending=flush() if github_enabled else 0)

    @bp.get("/api/health")
    def health():
        legacy = ignored_files()
        return jsonify(github=github_enabled, repo=repo, branch=branch, path=path,
                       token_set=token_set, pending=pending(), sync_secs=sync_secs,
                       gemini_env=gemini_env(), gemini_model=gemini_model,
                       ignored_files=len(legacy), ignored_sample=legacy[:5])

    @bp.get("/api/github/prs")
    def github_prs():
        """Count (and list) the repository's currently open pull requests."""
        if not repo:
            return jsonify(count=0, open_prs=[], repo="", error="No GitHub repo configured",
                           fetched_at=int(time.time())), 200
        fresh = (pr_cache["data"] is not None
                 and time.time() - pr_cache["at"] < PR_TTL)
        if not fresh:
            with pr_lock:
                fresh = (pr_cache["data"] is not None
                         and time.time() - pr_cache["at"] < PR_TTL)
                if not fresh:
                    prs, error = pr_fetcher(repo, pr_token)
                    merged, merged_error = merged_fetcher(repo, pr_token)
                    if merged_error and not error:
                        error = merged_error
                    pr_cache["data"] = (prs, merged, error)
                    pr_cache["at"] = time.time()
        prs, merged, error = pr_cache["data"]
        stale = int(time.time() - pr_cache["at"])
        st = 502 if error else 200
        return jsonify(count=len(prs), open_prs=prs[:10], merged=merged,
                       merged_numbers=[item["number"] for item in merged],
                       repo=repo, error=error,
                       age=stale, fetched_at=int(pr_cache["at"])), st

    @bp.get("/system/health")
    def health_system():
        if psutil is None:
            return jsonify(status="unavailable", error="psutil not installed"), 501
        ram = psutil.virtual_memory()
        disk = psutil.disk_usage("/")
        healthy = ram.percent < 90 and disk.percent < 90
        return jsonify(status="healthy" if healthy else "warning",
                       cpu_usage_pct=psutil.cpu_percent(interval=None),
                       ram_used_pct=ram.percent,
                       disk_free_mb=round(disk.free / (1024 ** 2), 2)), 200 if healthy else 500

    return bp
