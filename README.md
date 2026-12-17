# Wireless Mic Viewer

A desktop app for looking at wireless mic recordings and the call detector's labels: every mic's
spectrogram stacked full width, with each label drawn on the channel it was detected on.

## Using it

Double-click **Wireless Mic Viewer** on the desktop, then **Open recording folder** and choose the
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
| Display | The settings button: gain, range and the top frequency (Audacity's meanings), and the mic map folder |

### Labels

One Audacity label file per channel: `onset<TAB>offset<TAB>text` per line, with optional
`\<TAB>fmin<TAB>fmax` lines. File names end `_<set>_chNN.txt`, where `NN` is the track number from
the WAV names and `<set>` tells runs of the detector apart; when a folder has several sets, a menu in
the top bar picks one. Colours follow call-detector's call types (phee, trill, twitter, sd, …).

A combined recording's labels come as one `.txt` for all channels instead. Each label names its channel
as `ch=N`, counting from 1 in the combined file. It can also name its source mic as `mic=LK-2B`,
and then it goes on that mic's track whatever `ch` says. Every other `key=value` appears on the label
card. Labels with `source=uncertain` are drawn dashed. The detector's `predictions.json` also loads.

The viewer looks for label sets in four places: the recording folder, folders inside it with "label" in
the name, folders beside it with "label" in the name and the same first word (`S1_new_labels` next to
`S1_drift_corrected`), and any folder chosen with *Choose label folder*. One menu in the top bar lists
the sets from all of them. `[` and `]` step through the sets, to compare runs on the same calls.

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
- `src-tauri/src/lib.rs`: the Tauri commands (`list_dir`, `read_text`, `wav_info`, `spectrogram`,
  `read_audio`).
- `src/app/tiles.ts`: fetches 512-px tiles a few at a time, newest first, drops ones scrolled away,
  colours them with the roseus map.
- `src/domain`: file-name parsing, Audacity labels, the mic map CSV and proximity order, zoom maths.
- `src/ui`: the single screen.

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
