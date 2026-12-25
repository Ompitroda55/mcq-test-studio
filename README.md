# MCQ Test Studio (Electron)

A cross-platform desktop MCQ testing app built with **Electron** for **Windows**, **macOS**, and **Linux**.

## Features

- **Flexible CSV Import**: Drag & drop or browse for `.csv` files with columns:
  `Question, option a, option b, option c, option d, correct options`
  (Also tolerates minor header variations such as `optin d`, `correct answer`, `ans`, etc., quoted commas, multi-line cells, and UTF-8 BOM.)
- **Single & Multiple Correct Options**: Supports `A`/`B`/`C`/`D`, `1`–`4`, `option a`, exact option text, or multi-select values like `"A, C"` or `B;D`.
- **Timer Modes**:
  - **Total Test Time** (countdown for the entire test with auto-submit)
  - **Per Question Time** (countdown per question with optional auto-advance)
  - **Untimed** (tracks elapsed time only)
- **Question Selection & Randomization**:
  - All questions
  - Random N subset
  - Custom picker with live search, checkboxes, and range selector (e.g. `1-5, 8, 10-12`)
  - Toggle to **randomize question order**
  - Toggle to **shuffle option order (A–D)** while tracking the right answer
- **Feedback Modes**:
  - **At the end with marks** (standard exam mode with confirmation modal & full review)
  - **After each question** (instant practice mode showing correctness & marks delta)
- **Custom Marking & Negative Marking**: Set marks for correct answers, negative deduction for wrong answers, and optional marks for unanswered items, plus quick presets (`+1/0`, `+1/−0.25`, `+2/−0.5`, `+4/−1`).
- **Results & Export**: Visual score ring, accuracy & time taken, filterable question review (`All`, `Correct`, `Incorrect`, `Unanswered`, `Flagged`), **Retry Missed**, and **Export Results CSV**.
- **Light / Dark Mode** & **Keyboard Shortcuts** (`A–D` / `1–4` select, `←`/`→` navigate, `F` flag, `Shift+C` clear).

## Quick Start

```bash
cd mcq-test-app
npm install
npm start
```

## Build Installers (Windows, macOS, Linux)

```bash
# Build for your current OS
npm run build

# Target a specific OS
npm run build:win     # NSIS installer (.exe)
npm run build:mac     # macOS disk image (.dmg)
npm run build:linux   # AppImage & .deb
```

Built packages are output to the `dist/` directory.

## Run Unit Tests

```bash
npm test
```

## CSV Format Example

```csv
Question,option a,option b,option c,option d,correct options
Which planet is known as the Red Planet?,Venus,Mars,Jupiter,Saturn,B
Which of the following are prime numbers?,2,4,5,9,"A, C"
```
