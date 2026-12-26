"""Question filename validation, Markdown parsing, caching and API routes."""

import re
from collections import OrderedDict

from flask import Blueprint, jsonify, request

# Current data-branch filenames: U_ON_B_01_P1.md (part suffix optional).
# Also accept older subject files so existing question sets remain readable.
FN = re.compile(r"(U|R)_(ON|OFF)_(B|C|P|GK|E)_(\d+)(?:_P([12]))?\.md", re.I)
LEGACY_FN = re.compile(r"(U|R)_(ON|OFF)_(?:P|S)_(B|C|P|GK|E)_(\d+)\.md", re.I)
# Facebook-sourced files: any fb_*.md file is collected under the "FB"
# coaching/source option, whatever follows the prefix (e.g. fb_biology_1.md).
# A Facebook file that follows the usual structured layout
# (FB_ON_B_01_P1.md) also carries mode/subject/number/part like U_/R_ files;
# free-form fb_ names simply have no mode or subject.
FB_FN = re.compile(r"FB_(ON|OFF)_(B|C|P|GK|E)_(\d+)(?:_P([12]))?\.md", re.I)
FB_FREE_FN = re.compile(r"fb_([^/\\]+)\.md", re.I)
ST_CODE = {"correct": "c", "incorrect": "i", "skipped": "s", "": ""}
# File-view ordering/filtering: status groups sort incorrect -> correct ->
# skipped -> unattempted, keeping question-number order inside each group.
STATUS_RANK = {"incorrect": 0, "correct": 1, "skipped": 2, "": 3}
FILE_FILTERS = {"all", "incorrect", "correct", "skipped", "new"}
FILE_SORTS = {"number", "status"}
HEAD = re.compile(r"^[ \t]*###\s*Q\s*(\d+)[^\n]*\n", re.I | re.M)
SEC = re.compile(r"^[ \t]*##\s*(answer|explanation|status|category)[ \t]*:?[ \t]*([^\n]*)\n?", re.I | re.M)
KEYMAP = {"answer": "ans", "explanation": "exp", "status": "st", "category": "cat"}

# Canonical KaTeX Markdown question template.  Every question file (PDF
# imports, manual files and AI explanations) uses this layout:
#
#   ### Q 1
#
#   <stem, Bangla/English with $...$ KaTeX for math>
#
#   * <option A>
#
#   * <option B>
#
#   * <option C>
#
#   * <option D>
#
#   ## answer
#
#   <A|B|C|D>
#
#   ## explanation
#
#   <Markdown + $...$ / $$...$$ KaTeX>
#
#   ## status
#
#   <correct|incorrect|skipped|empty>
#
#   ## category
#
#   <starred|empty>
#
# See question_template.md and readme.md for the canonical layout and examples.
TEMPLATE = """### Q 1

প্রশ্নের স্টেম এখানে লিখুন। গাণিতিক অংশ KaTeX-এ লিখুন, যেমন $x^{2}$, $\\frac{1}{2}$, $\\pi$।

* প্রথম অপশন

* দ্বিতীয় অপশন

* তৃতীয় অপশন

* চতুর্থ অপশন

## answer

A

## explanation

ব্যাখ্যা এখানে লিখুন। প্রয়োজনে $...$ inline বা $$...$$ display KaTeX ব্যবহার করুন।

## status

## category

"""

# Worked example (stationary wave) in the exact template format.
TEMPLATE_EXAMPLE = """### Q 1

স্থির তরঙ্গে মূল তরঙ্গ এবং প্রতিফলিত তরঙ্গের মধ্যে দশা বৈষম্য কত?

* $\\dfrac{\\pi}{4}$

* $\\dfrac{\\pi}{2}$

* $\\pi$

* 2$\\pi$

## answer

C

## explanation

Is-763; (9.7-স্থির তরঙ্গ); স্থির তরঙ্গে প্রতিফলিত তরঙ্গ ও মূল তরঙ্গের প্রকৃতি অভিন্ন থাকলেও তাদের মধ্যে দশা বৈষম্য 180° হয়। একটি সুস্পন্দ ও একটি নিস্পন্দ বিন্দুর অন্তর্বর্তী দূরত্ব $\\frac{\\lambda}{4}$; পরপর দুটি সুস্পন্দ বা নিস্পন্দ বিন্দুর অন্তর্বর্তী দূরত্ব $\\frac{\\lambda}{2}$ ।

## status

## category

"""


def parse_name(name):
    m = FN.fullmatch(name or "")
    if m:
        coaching, mode, subject, number, part = m.groups()
        return {"co": coaching.upper(), "mo": mode.upper(), "sb": subject.upper(),
                "no": int(number), "part": int(part) if part else 0}
    legacy = LEGACY_FN.fullmatch(name or "")
    if legacy:
        coaching, mode, subject, number = legacy.groups()
        return {"co": coaching.upper(), "mo": mode.upper(), "sb": subject.upper(),
                "no": int(number), "part": 0}
    facebook = FB_FN.fullmatch(name or "")
    if facebook:
        mode, subject, number, part = facebook.groups()
        return {"co": "FB", "mo": mode.upper(), "sb": subject.upper(),
                "no": int(number), "part": int(part) if part else 0}
    free_facebook = FB_FREE_FN.fullmatch(name or "")
    if free_facebook and free_facebook.group(1).strip().strip("."):
        # Any other fb_*.md file (no path separators, something after fb_).
        return {"co": "FB", "mo": "", "sb": "", "no": 0, "part": 0}
    return None


def name_key(name):
    m = parse_name(name)
    if not m:
        return ("", 0, 0, (name or "").lower())
    # The filename is the tiebreaker so free-form fb_ files (no subject or
    # number to sort by) keep a stable, alphabetical order.
    return (m["sb"], m["no"], m["part"], (name or "").lower())


def parse(text):
    matches = list(HEAD.finditer(text))
    head = text[:matches[0].start()] if matches else text
    questions = []
    for i, match in enumerate(matches):
        block = text[match.end(): matches[i + 1].start() if i + 1 < len(matches) else len(text)]
        parts = SEC.split(block)
        question = {"n": int(match.group(1)), "stem": [], "opts": [], "ans": "", "exp": "", "st": "", "cat": ""}
        # Stem lines before the first option (blank lines are kept as ""
        # so multi-paragraph stems survive a parse/serialize round-trip).
        # Lines after the first option that are not a new ``*``/``-`` item
        # are continuations of the previous option (wrapped options).
        for line in parts[0].split("\n"):
            option = re.match(r"^\s*[*\-]\s+(.*)", line)
            if option:
                question["opts"].append(option.group(1).strip())
            elif question["opts"]:
                if line.strip():
                    question["opts"][-1] = (question["opts"][-1] + " " + line.strip()).strip()
            elif line.strip():
                question["stem"].append(line.strip())
            elif question["stem"]:
                question["stem"].append("")
        while question["stem"] and question["stem"][-1] == "":
            question["stem"].pop()
        for pos in range(1, len(parts) - 2, 3):
            question[KEYMAP[parts[pos].lower()]] = ((parts[pos + 1] or "") + "\n" + (parts[pos + 2] or "")).strip()
        status = question["st"].lower()
        question["st"] = ("incorrect" if re.search("incorrect|wrong", status) else
                          "correct" if "correct" in status else
                          "skipped" if "skip" in status else "")
        cat = (question.get("cat") or "").strip().lower()
        question["cat"] = "starred" if "star" in cat else ""
        questions.append(question)
    return head, questions


def serialize(head, questions):
    """Serialize in the canonical template layout (see TEMPLATE).

    Blank line between options and after each ``##`` header, matching
    the canonical KaTeX Markdown question template.
    """
    out = []
    for question in questions:
        stem = "\n".join(question["stem"]) + "\n\n" if question["stem"] else ""
        options = "\n\n".join("* " + option for option in question["opts"])
        out.append(f"### Q {question['n']}\n\n{stem}{options}\n\n## answer\n\n{question['ans']}\n\n"
                   f"## explanation\n\n{question['exp']}\n\n## status\n\n{question['st']}\n\n"
                   f"## category\n\n{question.get('cat', '')}\n")
    # an empty status/category leaves a run of blank lines; keep exactly one
    return head + re.sub(r"\n{3,}", "\n\n", "\n".join(out))


def merge_text(local, remote):
    """Union two versions of one question file.

    Used when a commit is rejected because the file changed on GitHub after we
    loaded it.  Overwriting the stored copy with ours would delete whatever the
    other writer recorded, so per question every value that is set on either
    side survives: a value we just recorded wins, and an empty one of ours
    takes the stored value.  Questions only one side has are kept.
    """
    local_head, local_questions = parse(local)
    remote_head, remote_questions = parse(remote)
    merged = {question["n"]: dict(question) for question in local_questions}
    for question in remote_questions:
        other = merged.get(question["n"])
        if other is None:
            merged[question["n"]] = question
            continue
        for field in ("stem", "opts", "ans", "exp", "st", "cat"):
            if not other.get(field) and question.get(field):
                other[field] = question[field]
    head = local_head if local_head.strip() else remote_head
    return serialize(head, [merged[number] for number in sorted(merged)])


def ans_index(question):
    answer = re.sub(r"[*`]", "", question["ans"]).strip()
    match = re.match(r"^\(?([A-Da-d1-4ক-ঘ১-৪])\)?(?:[\s.):]|$)", answer)
    if match:
        return "abcd1234কখগঘ১২৩৪".index(match.group(1).lower()) % 4
    for i, option in enumerate(question["opts"]):
        if option.lower() == answer.lower():
            return i
    return -1


class QuestionService:
    """Question business logic independent of Flask and the storage backend."""

    def __init__(self, load, save, list_names, lock, cache_max=24, cache_names=False):
        self.load_text = load
        self.save_text = save
        self.list_storage_names = list_names
        self.lock = lock
        self.cache_max = cache_max
        self.cache_names = cache_names
        self.pcache = OrderedDict()
        self.summaries = {}
        self.names_cache = []
        self.legacy_names = []

    @staticmethod
    def signature(text):
        return len(text), hash(text)

    def list_names(self):
        if self.cache_names and self.names_cache:
            return self.names_cache
        names = self.list_storage_names()
        markdown = [name for name in names if name.lower().endswith(".md")]
        valid = [name for name in markdown if parse_name(name)]
        self.names_cache = valid if self.cache_names else sorted(valid, key=name_key)
        self.legacy_names[:] = [name for name in markdown if not parse_name(name)]
        return self.names_cache

    def read(self, name, fresh=False):
        if not parse_name(name):
            raise ValueError("bad file name")
        # ``fresh`` asks the storage layer to re-read the file first, so a
        # change is applied on top of what GitHub currently has.  It is a no-op
        # while this file still has unsaved edits of its own.
        text = self.load_text(name, fresh=True) if fresh else self.load_text(name)
        signature = self.signature(text)
        cached = self.pcache.get(name)
        if cached and cached[0] == signature:
            self.pcache.move_to_end(name)
            return cached[1], cached[2]
        head, questions = parse(text)
        self.pcache[name] = (signature, head, questions)
        while len(self.pcache) > self.cache_max:
            self.pcache.popitem(last=False)
        return head, questions

    def summary(self, name):
        text = self.load_text(name)
        signature = self.signature(text)
        cached = self.summaries.get(name)
        if cached and cached[0] == signature:
            return cached[1]
        _, questions = self.read(name)
        value = [[question["n"], ST_CODE[question["st"]], 1 if question.get("cat") else 0]
                 for question in questions]
        self.summaries[name] = (signature, value)
        return value

    def write(self, name, head, questions):
        if not parse_name(name):
            raise ValueError("bad file name")
        self.save_text(name, serialize(head, questions))
        self.pcache.pop(name, None)

    def update(self, name, number, **fields):
        with self.lock:
            # Re-read the stored file first: another worker, device or tab may
            # have answered other questions in it since we last loaded it.
            head, questions = self.read(name, fresh=True)
            question = next((item for item in questions if item["n"] == number), None)
            if not question:
                raise ValueError("question not found")
            question.update(fields)
            self.write(name, head, questions)
            return dict(question)

    @staticmethod
    def as_dict(name, question):
        return {"file": name, "n": question["n"], "stem": "\n".join(question["stem"]),
                "opts": question["opts"], "ans": ans_index(question),
                "exp": question["exp"], "st": question["st"], "cat": question.get("cat", "")}

    def clear_caches(self):
        self.names_cache.clear()
        self.pcache.clear()
        self.summaries.clear()


def create_blueprint(service, save_new=None, warm=None):
    bp = Blueprint("questions", __name__)

    @bp.get("/api/template")
    def question_template():
        return jsonify(template=TEMPLATE, example=TEMPLATE_EXAMPLE)

    @bp.post("/api/question-file")
    def create_question_file():
        if not save_new:
            return jsonify(error="Manual question-file creation is not available."), 501
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        name = body.get("name")
        text = body.get("text")
        if not isinstance(name, str) or not parse_name(name.strip()):
            return jsonify(error="Invalid question filename. Use a name such as U_ON_B_01_P1.md or FB_ON_B_01_P1.md."), 400
        name = name.strip()
        if not isinstance(text, str) or not text.strip():
            return jsonify(error="Question text is empty. Start from the template."), 400
        _, items = parse(text)
        if not items:
            return jsonify(error="No questions found. Use the template (### Q 1 ...)."), 400
        for question in items:
            if not any(line.strip() for line in question["stem"]):
                return jsonify(error=f"Q{question['n']}: stem is empty."), 400
            if not 2 <= len(question["opts"]) <= 4:
                return jsonify(error=f"Q{question['n']}: provide 2 to 4 options."), 400
            answer = ans_index(question)
            if answer < 0 or answer >= len(question["opts"]):
                return jsonify(error=f"Q{question['n']}: answer must match an option (A–D, 1–4, ক–ঘ, ১–৪, or exact option text)."), 400
        try:
            location = save_new(name, text if text.endswith("\n") else text + "\n")
        except FileExistsError:
            return jsonify(error=f"{name} already exists. Choose a different number; existing files are not overwritten."), 409
        return jsonify(ok=True, filename=name, questions=len(items), location=location)

    @bp.get("/api/index")
    def api_index():
        try:
            names = service.list_names()
        except Exception as error:
            print(f"[index] listing failed: {error}", flush=True)
            return jsonify(error=f"Could not list question files: {error}"), 502
        # Warm the storage cache before taking the service lock so a cold
        # process does not hold the lock (and block every other request)
        # while it downloads each question file one at a time.
        if warm:
            warm(names)
        out = []
        with service.lock:
            for name in names:
                meta = parse_name(name)
                if not meta:
                    continue
                try:
                    out.append({"f": name, **meta, "q": service.summary(name)})
                except Exception as error:
                    print(f"[index] {name} failed: {error}", flush=True)
        return jsonify(out)

    @bp.post("/api/questions")
    def api_questions():
        body = request.get_json(silent=True)
        items = body.get("items") if isinstance(body, dict) else None
        if not isinstance(items, list):
            return jsonify(error="items required"), 400
        grouped = {}
        try:
            for filename, number in items[:60]:
                grouped.setdefault(filename, set()).add(int(number))
        except (TypeError, ValueError):
            return jsonify(error="bad items"), 400
        out = []
        with service.lock:
            for filename, numbers in grouped.items():
                if not parse_name(filename):
                    continue
                _, questions = service.read(filename)
                out.extend(service.as_dict(filename, q) for q in questions if q["n"] in numbers)
        return jsonify(out)

    @bp.get("/api/file/<name>")
    def api_file(name):
        if not parse_name(name):
            return jsonify(error="bad file name"), 400
        offset = max(0, request.args.get("offset", 0, type=int))
        limit = min(100, max(1, request.args.get("limit", 25, type=int)))
        status = (request.args.get("status") or "all").strip().lower()
        sort = (request.args.get("sort") or "number").strip().lower()
        if status not in FILE_FILTERS:
            return jsonify(error="bad status filter"), 400
        if sort not in FILE_SORTS:
            return jsonify(error="bad sort"), 400
        with service.lock:
            _, questions = service.read(name)
        counts = {"all": len(questions), "correct": 0, "incorrect": 0, "skipped": 0, "new": 0}
        for question in questions:
            counts[question["st"] or "new"] += 1
        # Filter and order on the question number first, so the page order is
        # stable while the user loads more items; only a status sort groups the
        # rows (incorrect -> correct -> skipped -> unattempted) by status.
        items = [q for q in questions if status == "all" or (q["st"] or "new") == status]
        items.sort(key=lambda q: (STATUS_RANK[q["st"]] if sort == "status" else 0, q["n"]))
        return jsonify(total=len(items), counts=counts, status=status, sort=sort,
                       items=[service.as_dict(name, q) for q in items[offset:offset + limit]])

    @bp.post("/api/category")
    def category_route():
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        cat = str(body.get("category") or "").strip().lower()
        if cat not in ("", "starred"):
            return jsonify(error="bad category"), 400
        try:
            service.update(body.get("file"), int(body.get("n")), cat=cat)
        except (ValueError, TypeError) as error:
            return jsonify(error=str(error)), 400
        return jsonify(ok=True)

    @bp.post("/api/status")
    def status():
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        if body.get("status") not in ("correct", "incorrect", "skipped"):
            return jsonify(error="bad status"), 400
        try:
            service.update(body.get("file"), int(body.get("n")), st=body["status"])
        except (ValueError, TypeError) as error:
            return jsonify(error=str(error)), 400
        return jsonify(ok=True)

    return bp
