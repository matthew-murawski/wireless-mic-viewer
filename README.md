# Wireless Mic Viewer

A desktop app for looking at wireless mic recordings and the call detector's labels: every mic's
spectrogram stacked full width, with each label drawn on the channel it was detected on.

## Using it

Double-click **Wireless Mic Viewer** on the desktop. It starts on the recording catalog (below). To open a
folder that is not in the catalog, use *Open other › Open recording folder* and choose the
folder with the session's `.wav` files (one per mic, named like `HomeCage_2026.07.13_S6_01-LK-8A.wav`).
Label files in the same folder, or in a `labels` folder inside it, load with it. Otherwise use the
label button in the top bar (or the session menu › *Choose labels folder…*). The app remembers the
labels folder and label set for each session.

| What | How |
| --- | --- |
| Move in time | Scroll, or drag a spectrogram |
| Zoom | Alt+scroll (or Ctrl+scroll) around the pointer |
| Scroll through mics | Shift+scroll, or the scrollbar |
| Row height | The *Row height* slider: every channel at once |
| Focus a mic | Click its name or the expand icon. The other mics shrink to a stack below; click one to switch. *All channels* or Esc goes back |
| Sort around a mic | The target icon on a row: that mic goes in the middle, the nearest mics directly above and below, and so on outward. *Restore order* undoes it |
| Session map | The *Session map* button: every label in the session, one row per mic. Click or drag to move there |
| Labels | Click one for its details. ←/→ step through labels in time, Space plays the selected one, F focuses its mic, double-click plays it |
| Playhead | Click a track or the time axis, then Space (or the play button above the axis) to listen from there |
| Denoised view | The *Denoised* button, or D: show and play denoised copies of the recording, when there are some (below) |
| Display | The settings button: gain, range and the top frequency (Audacity's meanings), and the mic map folder |

### Modes: View, Annotate and Edit

The bar above the time axis switches modes (1, 2, 3), with undo and redo (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y)
for every note and edit.

- **View**: as before. Click a track (or the time axis) to place the playhead; Space plays from it on
  that mic, and the view follows. With a label selected, Space plays the label.
- **Annotate**: click anywhere on a track to leave a note there, as a bubble; click a label to comment
  on it. *Notes & changes* lists every note and takes session-wide notes. Click a bubble to change it.
- **Edit**: works on an edited copy of the current label set; the detector's labels are never changed.
  Drag on a track to draw a label, drag a label to move it or its edges to resize it, right-click (or
  Delete) removes it, which is also how to reject one. Keys set the selected label's type, along the
  top row: Q phee, W trill, E twitter, R trillphee, T tsik, Y sd-peep, U cry, I other, O unknown.
  *Automatic / Edited* in View and Annotate switches between the two to compare them.

Every change to an edited copy is recorded with who made it and when (the *Changes* tab, and the label
card), and each edited label remembers the automatic label it came from.

Reviews save a moment after each change, to a folder beside the recording (`S1_drift_corrected_review`
next to `S1_drift_corrected`; for catalog sessions, `reviews/<session id>` in the catalog):
`review.json` holds the notes, edited copies and their history, and `edited_<label set>.txt` is each
edited copy as one Audacity label file, each label naming its mic (`mic=LK-2B`) and whether it was
`edit=kept`, `changed` or `added`.

### The catalog: calendar and list

The start screen shows every recording in the catalog, `D:\mic-catalog` unless another folder is chosen
with *Open other › Change catalog folder*. Without a catalog, the app starts with the folder button alone.

- **Calendar**: a month at a time, days coloured by dataset. The months on the left jump to any month.
  Click a day for its sessions, notes, setup changes and audio paths.
- **List**: experiment, dataset, day, session. Double-click a session to open it.
- The dataset names in the top bar are the colour key; click one to hide or show it.

A session opens with one row per channel, named by what its mic was aimed at (sync channels are left
out). Focal and background labels can be shown together or apart. The app tries each audio folder in
the catalog's order, so a recording that is not on this PC opens from the server.

The catalog is `datasets.json` (categories, datasets, audio folders, channel layouts), one JSON file per
dataset with its `days` and `sessions`, and the label files. The viewer only reads it, apart from saving reviews in its `reviews` folder.
`src/domain/catalog.ts` documents the fields.

### Labels

One Audacity label file per channel: `onset<TAB>offset<TAB>text` per line, with optional
`\<TAB>fmin<TAB>fmax` lines. File names end `_<set>_chNN.txt`, where `NN` is the track number from
the WAV names and `<set>` tells runs of the detector apart; when a folder has several sets, a menu in
the top bar picks one. Colours follow call-detector's call types (phee, trill, twitter, sd, …).

A combined recording's labels come as one `.txt` for all channels instead. Each label names its channel
as `ch=N`, counting from 1 in the combined file. It can also name its source mic as `mic=LK-2B`,
and then it goes on that mic's track whatever `ch` says. Every other `key=value` appears on the label
card. Labels with `source=uncertain` are drawn dashed. Labels that overlap on one mic (a background call under a focal one) are drawn in lanes, one above the other. The detector's `predictions.json` also loads.

The viewer looks for label sets in four places: the recording folder, folders inside it with "label" in
the name, folders beside it with "label" in the name and the same first word (`S1_new_labels` next to
`S1_drift_corrected`), and any folder chosen with *Choose label folder*. One menu in the top bar lists
the sets from all of them. `[` and `]` step through the sets, to compare runs on the same calls.

### Algorithms and provenance

Two spreadsheets in the catalog's `provenance` folder say which labeling algorithm made which labels:
`algorithms.csv` (one row per algorithm version: method, training data, settings, evaluation, the
version it was built from) and `label_sets.csv` (one row per run on one recording, with when it ran and
whether a person checked it). The **Algorithms** button on the start screen (or *Algorithms…* in the
session menu) shows them; with a session open, the top bar names the algorithm behind the labels on
screen. The viewer only reads them. `docs/provenance.md` describes every column, and the `provenance`
folder here has blank copies to start from.

### Denoised copies

When a folder beside the recording has "denoised" in its name and the same first word (`S1_denoised` next
to `S1_drift_corrected`), the *Denoised* button switches the spectrograms and playback to the files in it.
Each copy needs the same file name, sample rate and length as the original; a mic without one keeps showing the
original. Sessions always open on the original. The viewer doesn't make the copies, and they are only for
looking and listening: short calls during cage bumps, tsiks above all, can be missing from them.

### Mic map

Sorting by distance reads the Mic Map app's spreadsheet for the session's date,
`<mic map data folder>/<room>/<date>/mic_map.csv`. Choose the mic map's data folder once in the
settings popover; the date comes from the session name and can be changed there. The viewer only
reads it. The rows also show each mic's cage and monkeys.

## How it works

- `src-tauri/micdsp`: reads WAV files a range at a time (PCM 8–32 bit, float 32/64) and computes
  spectrogram tiles: Hann window (512 samples at 48 kHz, the same length in time at other rates),
  zero padding ×4, linear frequency axis. Tiles hold levels in dB, so gain and range changes only
  re-colour.
- `src-tauri/src/lib.rs`: the Tauri commands (`list_dir`, `read_text`, `write_text`, `user_name`, `wav_info`,
  `spectrogram`, `read_audio`).
- `src/app/tiles.ts`: fetches 512-px tiles a few at a time, newest first, drops ones scrolled away,
  colours them with the roseus map.
- `src/domain`: file-name parsing, the catalog, Audacity labels, the mic map CSV and proximity order, zoom maths,
  reviews (`review.ts`: notes, edited label copies, their history, undo and redo) and the provenance sheets
  (`provenance.ts`).
- `src/ui`: the start screen (`Home`, `CalendarView`, `ListView`, `DayPanel`) and the viewer.

## Developing

```
npm install
npm run dev        # the UI in a browser, with a made-up demo session
npm test           # domain tests
cargo test -p micdsp --manifest-path src-tauri/Cargo.toml   # WAV and spectrogram tests
npm run app:dev    # the desktop app (needs Rust and the Tauri prerequisites)
npm run app:build  # the Windows installer, on Windows
```

## Installing and updates

Same as Mic Map: the **Build** workflow makes a Windows installer (current user, desktop icon). A
`v*` tag publishes a GitHub release that installed copies update from. Add the
`TAURI_SIGNING_PRIVATE_KEY` repository secret first. The app uses the same update key as Mic Map, so
the same secret works.

```
npm version patch
git push --follow-tags
```
