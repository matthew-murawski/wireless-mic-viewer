# Algorithm provenance

Two spreadsheets record which labeling algorithm made which labels. They are plain CSV files, so they
open in Excel or Google Sheets for anyone, the viewer shows them on its **Algorithms** page, and
Claude Code (or a run script) can add rows to them as text.

| File | One row per | Says |
| --- | --- | --- |
| `algorithms.csv` | algorithm version | what the algorithm is, how it was made, how it scored |
| `label_sets.csv` | algorithm run on one recording | which labels it made, when, and whether a person checked them |

`label_sets.csv` points at `algorithms.csv` through `algorithm_id`, so each algorithm is described
once however many recordings it ran on.

## Where they live

In a `provenance` folder inside the recording catalog (`D:\mic-catalog\provenance`), next to
`datasets.json`. The Algorithms page can read them from another folder instead (*Change folder…*).
Blank copies with the right columns are in this repository's `provenance` folder; copy them there to
start. The viewer only reads them.

## Conventions

- **IDs never change.** Once an `algorithm_id`, `label_set_id` or `run_id` is written, other rows and
  files may point at it. Make a new ID for a new version; don't rename or reuse old ones.
- **Unknown is not blank.** Write `unknown` when a fact is lost (as for the Hopkins labels), and leave a
  cell blank only when it doesn't apply (`parent_id` of a first version). The page greys out both.
- **Dates and times** as `2026-12-18` or `2026-12-18T14:05:00`, so they sort as text. Excel may
  rewrite them when it saves; save as *CSV UTF-8* and check, or edit the files with Claude Code.
- **Lists inside a cell** (settings, sessions) separated by `;`, so the cell needs no quotes.
- Columns the viewer doesn't know are kept and shown as they are, so a new column can be added
  any time.

## algorithms.csv

| Column | What goes in it |
| --- | --- |
| `algorithm_id` | Short stable ID, e.g. `bg-detector-v2.1`. Required. |
| `name` | Human name, e.g. *Background call detector*. |
| `version` | e.g. `2.1`, or `unknown`. |
| `parent_id` | The `algorithm_id` this version was built from; blank for a first version. The page shows the chain. |
| `status` | `experimental`, `current`, `legacy` or `retired`. |
| `created_date` | When this version was made. |
| `author` | Who made it. |
| `code_ref` | Git commit or tag of the code, so the version names exactly one piece of code. |
| `model_file` | Path to the trained weights. |
| `model_checksum` | e.g. `sha256:…` of the weights file, to tell whether two runs used the same model. |
| `description` | One line: what it does. |
| `method_summary` | The approach and what sets it apart. |
| `training_data` | What it was trained on (sessions, number of calls, how they were checked). |
| `key_settings` | Thresholds, frequency band, minimum call length, … |
| `changes_from_parent` | What changed since `parent_id`. |
| `eval_summary` | How it scored, and on what held-out data. |
| `notes` | Anything else. |

## label_sets.csv

| Column | What goes in it |
| --- | --- |
| `label_set_id` | Stable ID for this set of labels, e.g. `bg-v2.1_M93A_2017-05-03_S2`. Required. |
| `run_id` | Shared by every row from one batch run, e.g. `bg-v2.1_2026-12-20`. The page groups by it. |
| `algorithm_id` | The algorithm that made the labels (a row of `algorithms.csv`). |
| `subject` | Monkey or group, e.g. `M93A`. |
| `session` | The catalog session's `id` (as in the dataset's sessions file), so the viewer can find the row when that session is open. |
| `label_kind` | `focal` or `background`. |
| `source_audio` | The recording the algorithm ran on. |
| `label_file` | The label file, or the folder of per-channel files: relative to the catalog folder or a full path. For sessions opened from a folder, the viewer matches on this. |
| `generated_at` | When the labels were made. |
| `generated_by` | Who or what ran it (a person, a script). |
| `run_settings` | Settings for this run, if they differ from the algorithm's `key_settings`. |
| `human_review` | `none`, `partial` or `full`, or a short note (e.g. `full at Hopkins`). |
| `reviewed_by` | Who checked them. |
| `review_date` | When. |
| `derived_from` | For labels made from other labels (an edited copy, a merge), the `label_set_id` they came from. |
| `notes` | Anything else. |

## In the viewer

- **Algorithms** (start screen, or the session menu): every algorithm with its details and lineage, and
  its label sets grouped by run with how many were checked. Problems in the sheets (an unknown
  `algorithm_id`, a duplicate ID, a missing parent) are listed at the top.
- With a session open, the top bar shows which algorithm made the labels on screen. Click it for the
  algorithm, with the session's label sets marked. *No provenance record* means `label_sets.csv` has no
  row for those labels yet.
