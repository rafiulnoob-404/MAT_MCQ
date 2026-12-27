# MAT MCQ Practice Hub

A Flask app for admission-test practice with question files, KaTeX Markdown,
flashcards, optional Gemini AI, local TTF fonts, and optional GitHub-backed data.

## Run

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Open <http://127.0.0.1:5000>. Marked, KaTeX, and built-in Google fonts load
from CDNs, so the browser needs internet access for those resources. The app
has no built-in authentication; protect it before public deployment.

With GitHub-backed storage a single Gunicorn worker is still the simplest
setup, but several workers (or a second instance) no longer lose practice
progress: each change is re-read from GitHub before it is applied, pushed a few
seconds later, and merged with the stored file if someone else committed it
first. See "Practice progress and syncing" below.

## Questions and files

Question files use this layout:

```markdown
### Q 1

Question stem; math uses KaTeX, e.g. $x^{2}$ or $\frac{1}{2}$.

* Option A

* Option B

* Option C

* Option D

## answer

C

## explanation

Explanation with $...$ inline or $$...$$ display math.

## status

## category
```

`## category` sits right after `## status`. Write `starred` to star the
question (empty means unstarred); old files without the section simply read as
unstarred.

Use **Files → Template** to view/copy the template, or **New question file**
to create a Markdown file. Existing files are not overwritten. Full blank
example: [`question_template.md`](question_template.md).

Question files are grouped by coaching, online/offline mode, subject and part.
The data branch uses names such as `U_ON_B_01_P1.md` and `U_ON_B_01_P2.md`:
`U` is UNMESH (`R` is RETINA), `ON`/`OFF` is online/offline, `B` is
Biology, `01` is the set number, and trailing `P1`/`P2` means Part 1/Part 2.
Chemistry, Physics, General Knowledge, and English use `C`, `P`, `GK`, and `E`.
Some older files do not have a part suffix; those remain available but are not
included when a specific part is selected.

Files collected from Facebook use an `fb_` prefix: **any** `.md` file whose
name starts with `fb_` (for example `fb_biology_set_1.md` or
`fb_2025_mcq.md`) is collected under the **Facebook** coaching option on the
Questions tab — no other part of the name has to follow the pattern above —
and it also appears in the Files tab like every other question file. A
free-form `fb_` name carries no mode or subject, so it shows under *All
coaching* and *Facebook* (with the mode/subject filters left on *All*). If a
Facebook file does follow the structured layout, such as
`FB_ON_B_01_P1.md` (also what **New question file** creates when Facebook is
picked as the coaching), it additionally takes part in the mode, subject and
part filters like a `U_`/`R_` file.

### Finding and practising files

The **Files** tab lists every question file with its progress and can narrow a
large library quickly:

- **Search files…** matches the readable subject, file number and part label,
  or the raw filename.
- **Status** chips filter by *Not started*, *In progress* and *Completed* — a
  file is complete once every question has been answered, right or wrong — and
  the chip counts follow the current search.
- **Sort** by name, *Least done* first, or *Most questions*.
- Opening a file shows **Practice all**, **Practice unattempted (n)** and
  **Review incorrect (n)**. Each starts a round for that selection, and the
  banner above the question states what is being practised.
- Inside a file, the **Show** chips filter the question list by *Incorrect*,
  *Correct*, *Skipped* or *Unattempted* (counts sit in the chips), and **Sort**
  orders it by question number or by status (incorrect → correct → skipped →
  unattempted). The status sort is remembered in the browser; reopening a file
  always starts on *All*.
- Every question row in a file also carries a **★** button; one tap stars it
  (or clears the star) straight into the file's `## category` line.
- Per-question **Practice this question** works as before.
- **★ Starred** on the practice tab narrows the deck to starred questions (the
  count sits in the chip), and the dashboard's **Practice starred** card starts
  a round of every starred question across all files.

## Hand-calculation pad

A floating **Hand Calculation** button sits at the bottom-right of every
screen (above the mobile bottom nav; a round icon on very narrow phones). It
opens a small grid-paper pad for quick working:

- **Write** with a finger, stylus or mouse. Pick one of seven ink colours or a
  custom colour, and one of five nibs — thin, medium, thick, dashed or dotted —
  as in Samsung Notes.
- **Straighten lines** is a switch beside the paper previews: with it on, the
  wobble is taken out of a stroke, so a shaky hand-drawn rule lands as a clean
  line while a real curve keeps its bend.
- **S-Pen style ink.** A stroke is a filled band with a width of its own, not a
  line of one thickness: it swells where the nib is pressed, thins on a fast
  flick, tapers at the ends and closes its loops cleanly. The centreline is
  resampled and lightly averaged, so fast loops and signatures stay smooth.
  A deliberate corner is detected and kept: the stroke is built as separate runs
  meeting exactly on the angle, each finished with a nib-round cap, so a written
  corner is crisp and full width instead of being rounded into a blob or pinched
  thin. Strokes are batched into animation frames, so a 240 Hz stylus does not
  produce more work than the screen can show.
- **Resize the paper.** The `−` / `+` buttons in the title bar grow or shrink
  the sheet itself (about 67 %–129 %), and the grid, ruler or dots grow with it
  so the writing space always matches the squares. There is no zoom or panning
  to fight with — the handwriting stays exactly where it was put.
- **Five paper styles.** Plain, squared, ruled, dotted and graph paper, picked
  from the row of little previews under the tools. The choice is remembered,
  and the handwriting carries over untouched when you change paper.
- **Eraser** rubs out ink under the cursor, **undo** steps back (including
  undoing a clear), **clear** empties the sheet, and **✕** or **Escape**
  closes the pad. On touch screens a tap outside it closes the pad too.
- The pad is mostly paper: a slim title bar, then the grid canvas filling about
  three quarters of the panel, with compact colour/pen/eraser controls beneath.
  A short usage hint appears on the paper once and fades away.
- Ink stays on the pad while it is closed and re-opened, survives rotation and
  resizing, and the pen colour/width choice is remembered per browser. In the
  dark theme the paper turns dark and the ink brightens so it stays readable.

All pad labels, tooltips and hints are in English. The pad is announced as a
dialog.

Storage changes sync to GitHub quietly in the background; there is no sync bar
on the home page.

## Dashboard pull requests

The dashboard has a **Pull requests** card that shows how many pull requests
are open on the configured GitHub repository (`DATA_REPO`, falling back to
`rafiulnoob-404/MAT_MCQ`) and which pull requests were merged recently — for
example `PR #47 merged`, `PR #48 merged`. The data comes from
`/api/github/prs`:

```json
{"count": 1,
 "open_prs": [{"number": 24, "title": "…", "url": "…", "branch": "…", "user": "…"}],
 "merged": [{"number": 48, "title": "…", "url": "…", "branch": "…", "merged_at": "2026-12-16T07:15:51Z"}],
 "merged_numbers": [48, 47, 46, 45, 44],
 "repo": "rafiulnoob-404/MAT_MCQ", "error": "", "age": 0, "fetched_at": 1797405280}
```

- The backend calls the GitHub REST API — `GET /repos/{repo}/pulls?state=open`
  for the open count and `GET /repos/{repo}/pulls?state=closed&sort=updated&direction=desc`
  for merged PRs (closed PRs without `merged_at` are dropped, the rest sorted by
  merge time, newest first, 5 kept) — using `GITHUB_TOKEN` when it is configured
  so private repositories work. The answer is cached for 60 seconds so the
  dashboard does not hit GitHub on every visit.
- The card shows the open count with a `PR #24 open` chip, then a **Merged**
  row of chips (`PR #48 merged`, `PR #47 merged`, …) — so you can see which PR
  numbers and branches have already been merged. Each chip links straight to
  that pull request and its tooltip carries the title, branch and merge date
  (`merged 2026-12-16`). A **View all pull requests ›** link (and tapping the
  card body) opens the repository's pull-request page. With no open PRs it says
  "No open pull requests"; if the repository has no pull requests at all the
  card body only shows a message instead of opening a tab; if the GitHub API
  cannot be reached the card says the status is unavailable and still links to
  the pulls page.
- Because the card now contains real links, it is no longer `role="button"` —
  keyboard users tab to the chips and the "View all" link instead.
- The card is a full-width sibling of the other dashboard cards, so it carries
  the same bottom gap (`#goprs{margin-bottom:18px}`) and no longer overlaps the
  donut card below it (its soft shadow used to run into the next card).

## Flashcards, AI and fonts

- Flashcards are subject-wise Markdown files; KaTeX works in card content.
- The card editor opens in raw Markdown mode with a live rendered preview; switch
  to **Visual editor** if you prefer the formatting toolbar. Escape or a tap
  outside the panel closes it, Ctrl/⌘+Enter saves, and the Highlight button
  works with or without a selection.
- AI can generate/edit question explanations and format cards. Formatting
  policies are sent through Gemini's `systemInstruction` field — the active
  prompts are visible under **Settings → System prompt** (with a hint showing
  whether the `<mark>` highlight rules are present), and the raw JSON is at
  `/api/ai/system-prompt`.
- AI explanations and formatted cards highlight key terms with
  `<mark>…</mark>` (and `<u>…</u>` when useful); both tags render and survive
  editing.
- Explanations have no word limit and also explain every other option
  (why it is wrong and what would make it correct). Card formatting always
  returns a different layout when the input is already formatted; if Gemini
  returns the same text, the editor keeps your card and says so.
- Formatting a card also detects its subject: the format-card API returns a
  `subject` code (`B`, `C`, `P`, `GK`, `E` or `general`) alongside the new
  body. In the card editor the matching subject chip is selected automatically,
  and the card-list **AI format** action saves the card straight into that
  subject (moving it there when it was filed elsewhere). The request may send
  `current_subject` so the detector can keep the card's present subject when
  nothing clearly points elsewhere, and `detect_subject: false` skips detection
  altogether.

### Studying cards

- **Study** opens the current subject — or just the cards matching the search
  box — as a deck. The deck is shuffled on every round by default; the
  **Shuffle: on/off** button on the Cards tab turns that off, and the choice is
  remembered in the browser.
- Each card types itself out; tap the card to reveal everything at once.
- **Got it** moves on, **Again** puts the card back at the end of the round (a
  card comes back at most twice), and **← Back** steps to the previous card
  without losing your place. A progress bar and a card counter show where you
  are in the round.
- Keyboard: `Space` or `→` marks the card as known (or finishes the typing
  animation first), `R` marks it again, `←` goes back, and `Esc` closes the
  study screen. Shortcuts are ignored while a text field or the editing modal
  has focus.
- The round summary shows how many cards were reviewed, how many were marked
  again and the deck size; **Study again** starts a freshly shuffled round.
- The **Search cards…** box filters by card text, subject name or subject code,
  and the counter above the list shows how many cards match.
- Put `.ttf` files in `fonts/`, then refresh the app. They appear under
  **Settings → Font** and can be applied to the interface. The selected font
  is saved in browser settings.

Legacy image links like
`![sol](images/Final_Model_Test_Live_Exam_05/q100_sol1.png)` load from
`questions/images/` in local storage or `<DATA_PATH>/images/` on the configured
data branch. The app does not rename image files.

## Storage and configuration

By default, questions live in `questions/` and cards in `flashcard/`. GitHub
storage is enabled when `GITHUB_TOKEN` is set. By default the app reads/writes
this repository's `data` branch; set `DATA_REPO` to use another repository.
Existing edits sync in the background; question creation never overwrites a file.

| Variable | Default | Purpose |
|---|---|---|
| `QUESTIONS_DIR` | `questions/` | Local question directory |
| `FLASHCARD_DIR` | `flashcard/` | Local card directory |
| `GITHUB_TOKEN` | empty | GitHub storage token |
| `DATA_REPO` | `rafiulnoob-404/MAT_MCQ` | GitHub repository in `owner/repo` form |
| `DATA_BRANCH` | `data` | GitHub data branch |
| `DATA_PATH` | `questions` | Question directory in repository |
| `DATA_FC_PATH` | `flashcard` | Flashcard directory in repository |
| `SYNC_SECS` | `60` | Background sync interval (backstop) |
| `FLUSH_DELAY` | `5` | Seconds after a change before it is pushed |
| `REVALIDATE_SECS` | `45` | Age at which a cached file is re-checked (`0` disables) |
| `GEMINI_API_KEY` | empty | Server-side Gemini API key |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | Gemini model |
| `MAX_UPLOAD_MB` | `32` | Maximum API request size |
| `PORT` | `5000` | Flask server port |

### Practice progress and syncing

An answer is stored in the server's memory first and committed to the data
branch a moment later, so the three things that used to lose progress are
handled explicitly:

- **A change is pushed `FLUSH_DELAY` seconds after it happens**, not on the next
  `SYNC_SECS` tick, and the browser also asks for a commit when the tab is
  hidden or closed. A restart, redeploy or host spin-down therefore has a
  window of seconds rather than minutes in which to lose an answer.
- **A file is re-read before it is changed.** Once a cached copy is older than
  `REVALIDATE_SECS` it is refreshed with a conditional GET (an unchanged file
  answers `304` and is not downloaded again), and a write re-reads it first, so
  a change is applied on top of what the data branch currently holds. Without
  this a long-lived process keeps serving — and then re-saving — the copy it
  downloaded at startup, which is how an old cache once reverted a merged pull
  request.
- **A rejected commit is merged, not overwritten.** If the file changed on
  GitHub after it was loaded, the stored copy is fetched, both versions are
  combined per question (a value recorded on either side is kept, and an empty
  field of ours takes the stored one), and the commit is retried. Before, only
  the file's `sha` was refreshed and our whole copy was written over the other
  writer's, silently deleting their answers.

`/api/health` reports `pending`, the number of files that have not reached
GitHub yet; it should be `0` a few seconds after an answer.

The app exposes question/index/status, flashcard, template, AI, health, sync,
GitHub pull-request count, font, and legacy image endpoints. PDF conversion and
its optional dependencies are not part of this app.
