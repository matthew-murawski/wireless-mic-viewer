import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { TileCache } from "../app/tiles";
import { useReview } from "../app/useReview";
import type { MicMap, Session, SessionChannel } from "../app/useSession";
import { describePlace, distance, proximityOrder } from "../domain/micmap";
import type { DisplaySettings } from "../domain/roseus";
import { addLabel, addNote, deleteLabel, deleteNote, editedLabels, labelProvenance, startTrack, trackKey, TYPE_KEYS, updateLabel, updateNote, type Note, type NoteTarget } from "../domain/review";
import type { Label } from "../domain/session";
import { clampStart, formatTime, labelColour, labelLanes, MAX_ZOOM, MIN_ZOOM, secondsPerPixel, tickStep, zoomFor } from "../domain/view";
import type { Source } from "../storage/source";
import { ChannelCanvas, type SpecSettings } from "./ChannelCanvas";
import { Icon } from "./Icon";
import { LabelEditBox, ModeBar, modeHint, NoteEditor, ReviewPanel, type Mode, type NoteDraft } from "./ReviewParts";
import { SessionMap } from "./SessionMap";

export interface ViewerSettings extends DisplaySettings {
  fmax: number;
  rowH: number;
  showMap: boolean;
}

interface Props {
  source: Source;
  session: Session;
  /** Show and play the denoised copies, where a mic has one. */
  denoised: boolean;
  micMap: MicMap | null;
  micMapNote: string | null;
  settings: ViewerSettings;
  onSettings: (patch: Partial<ViewerSettings>) => void;
  onChooseMicMapFolder: () => void;
}

const RAIL = 188;
const GAP = 2;
const MINI_ROW = 18;
/** Playback reads the recording this many seconds at a time, and keeps this much read ahead. */
const CHUNK = 6;
const AHEAD = 12;
/** The shortest label that can be drawn or left after a resize. */
const MIN_LABEL = 0.005;
/** How near a label's edge, in pixels, a drag resizes it instead of moving it. */
const EDGE = 6;
/** Width of the notes and changes panel. */
const PANEL_W = 320;

type Drag =
  | { kind: "pan"; x: number; t0: number; moved: boolean }
  | { kind: "draw"; track: number; x: number; t: number; moved: boolean }
  | { kind: "label"; id: string; track: number; zone: "move" | "onset" | "offset"; x: number; onset: number; offset: number; moved: boolean };

function windowFor(sampleRate: number): number {
  // Audacity's 512-sample window at 48 kHz; the same length in time at other rates.
  let w = 512;
  while (w * 48000 < 512 * sampleRate && w < 8192) w *= 2;
  return w;
}

const FIELD_NAMES: Record<string, string> = {
  call: "Type score",
  call_type_score: "Type score",
  conf: "Detection",
  segment_score: "Detection",
  target_ref_db: "Over ref.",
  target_reference_db: "Over ref.",
  dish_margin_db: "Dish margin",
  trill_contour_db: "Trill contour",
  mic: "Source mic",
  was: "Was",
  source: "Source",
  cage: "Cage",
  margin_db: "Margin",
  checked: "Checked by",
  why: "Why uncertain",
  monkeys: "Monkeys",
  lines: "Lines",
  id: "ID",
  layer: "Label type",
  animal: "Monkey",
  source_mic: "Source mic",
  old_type: "Detector type",
  old_ch: "Detector ch.",
  type_score: "Type score",
  source_score: "Source score"
};

/** One of the detector's details on the label card, with a friendlier name where we know it. */
function FieldRow({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt title={name}>{FIELD_NAMES[name] ?? name.replace(/_/g, " ")}</dt>
      <dd className="mono">{value}</dd>
    </>
  );
}

export function Viewer({ source, session, denoised, micMap, micMapNote, settings, onSettings, onChooseMicMapFolder }: Props) {
  const { duration } = session;
  const copies = denoised ? session.denoised : null;
  const pathOf = useCallback((c: SessionChannel) => copies?.get(c.track) ?? c.path, [copies]);
  const cache = useMemo(() => new TileCache(source, settings), [source, session.folder]); // eslint-disable-line react-hooks/exhaustive-deps
  const [version, setVersion] = useState(0);
  useEffect(() => cache.subscribe(() => setVersion((v) => v + 1)), [cache]);
  useEffect(() => cache.setDisplay(settings), [cache, settings.gainDb, settings.rangeDb]); // eslint-disable-line react-hooks/exhaustive-deps

  const spec: SpecSettings = useMemo(() => ({ fmax: Math.min(settings.fmax, session.sampleRate / 2), window: windowFor(session.sampleRate) }), [settings.fmax, session.sampleRate]);

  // Layout: the spectrogram width comes from the time axis track, which lines up with every row.
  const axisRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [gutter, setGutter] = useState(0);
  const [scroll, setScroll] = useState({ top: 0, height: 800 });
  useLayoutEffect(() => {
    const el = axisRef.current;
    const sc = scrollRef.current;
    if (!el || !sc) return;
    // The rows' spectrograms are as wide as the stack's inside (scrollbar excluded) minus the rail;
    // the axis gets the same right inset as the scrollbar so its ticks line up.
    const measure = () => {
      setWidth(Math.max(0, sc.clientWidth - RAIL));
      setGutter(sc.offsetWidth - sc.clientWidth);
      setScroll({ top: sc.scrollTop, height: sc.clientHeight });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(sc);
    return () => ro.disconnect();
  }, []);

  const [view, setView] = useState({ t0: 0, zoom: 12 });
  const fitted = useRef(false);
  useEffect(() => {
    if (!fitted.current && width > 0) {
      fitted.current = true;
      setView({ t0: 0, zoom: zoomFor(Math.min(30, duration), width) });
    }
  }, [width, duration]);
  const spp = secondsPerPixel(view.zoom);
  const viewEnd = view.t0 + width * spp;
  useEffect(() => cache.newGeneration(), [cache, view, settings.rowH]);

  // The review: notes, and the edited copy of the current label set.
  const rv = useReview(source, session);
  const [mode, setModeState] = useState<Mode>("view");
  const [panel, setPanel] = useState(false);
  const [showEdited, setShowEdited] = useState(true);
  const labelSet = session.labelSets.find((x) => x.key === session.labelSetKey);
  const editKey = session.labelSetKey ? trackKey(session.labelSetKey, labelSet?.folder) : "manual";
  const editName = labelSet ? (labelSet.kind === "per-channel" || labelSet.kind === "catalog" ? labelSet.tag : labelSet.files[0]?.file ?? labelSet.tag) : "hand-drawn labels";
  const edited = rv.review.tracks[editKey] ?? null;
  const usingEdited = !!edited && (mode === "edit" || showEdited);
  const labels = useMemo(() => (usingEdited ? editedLabels(edited!) : session.labels), [usingEdited, edited, session.labels]);
  /** Which labels a note on a label was left on (the set, and automatic or edited). It shows with either, for that set. */
  const labelsKey = `${editKey}|${usingEdited ? "edited" : "auto"}`;
  const setMode = useCallback(
    (m: Mode) => {
      setModeState(m);
      if (m === "edit") setShowEdited(true);
    },
    []
  );
  // Edit mode works on the edited copy: make it the first time it's needed.
  const { apply, stamp } = rv;
  useEffect(() => {
    if (mode === "edit" && !edited && rv.state !== "loading") apply((r) => startTrack(r, editKey, editName, session.labels, stamp()));
  }, [mode, edited, editKey, editName, session.labels, rv.state, apply, stamp]);

  const [focusTrack, setFocusTrack] = useState<number | null>(null);
  const [sortTrack, setSortTrack] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // Row order: by track, or around the focal mic when sorting.
  const placeOf = useCallback((c: SessionChannel) => micMap?.places.get(c.mic), [micMap]);
  const ordered = useMemo(() => {
    const focal = session.channels.find((c) => c.track === sortTrack);
    return focal && micMap ? proximityOrder(session.channels, focal, placeOf) : session.channels;
  }, [session.channels, sortTrack, micMap, placeOf]);

  const labelsByTrack = useMemo(() => {
    const m = new Map<number, Label[]>();
    for (const l of labels) {
      if (!m.has(l.track)) m.set(l.track, []);
      m.get(l.track)!.push(l);
    }
    return m;
  }, [labels]);
  // Labels that overlap on one mic (a background call under a focal one) go in lanes, one above the other.
  const lanesByTrack = useMemo(() => new Map([...labelsByTrack].map(([t, ls]) => [t, labelLanes(ls)])), [labelsByTrack]);
  const selectedLabel = labels.find((l) => l.id === selected) ?? null;
  const selectedEdited = usingEdited && selected ? edited!.labels.find((l) => l.id === selected) ?? null : null;

  const isFocus = focusTrack !== null && session.channels.some((c) => c.track === focusTrack);
  // A catalog session has a handful of channels, so its rows share the whole height.
  const fillH = session.catalog ? Math.floor(scroll.height / session.channels.length) - GAP : 0;
  const rowH = isFocus ? MINI_ROW : Math.max(settings.rowH, Math.min(400, fillH));
  const focusH = Math.max(220, Math.min(560, scroll.height - ordered.length * (MINI_ROW + GAP) - 16));
  const listTop = isFocus ? focusH + 10 : 0;

  // Keep the focal row in sight after sorting.
  useEffect(() => {
    if (sortTrack === null || !scrollRef.current) return;
    const i = ordered.findIndex((c) => c.track === sortTrack);
    const sc = scrollRef.current;
    sc.scrollTop = Math.max(0, listTop + i * (rowH + GAP) - sc.clientHeight / 2 + rowH / 2);
  }, [sortTrack, ordered]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveTo = useCallback(
    (t0: number, zoom = view.zoom) => setView({ zoom, t0: clampStart(t0, width, zoom, duration) }),
    [view.zoom, width, duration]
  );

  // Wheel: scroll in time; Alt or Ctrl zooms around the pointer; Shift scrolls the rows.
  const stageRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const v = viewRef.current;
      const s = secondsPerPixel(v.zoom);
      const axis = axisRef.current?.getBoundingClientRect();
      if (e.altKey || e.ctrlKey) {
        e.preventDefault();
        const x = axis ? Math.max(0, Math.min(axis.width, e.clientX - axis.left)) : 0;
        const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom + (e.deltaY > 0 ? 1 : -1)));
        const tAt = v.t0 + x * s;
        setView({ zoom: z, t0: clampStart(tAt - x * secondsPerPixel(z), axis?.width ?? 0, z, duration) });
      } else if (e.shiftKey) {
        e.preventDefault();
        if (scrollRef.current) scrollRef.current.scrollTop += e.deltaY || e.deltaX;
      } else {
        e.preventDefault();
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        setView({ zoom: v.zoom, t0: clampStart(v.t0 + d * s, axis?.width ?? 0, v.zoom, duration) });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [duration]);

  // The playhead: where free playback starts. Click a track (or the time axis) to place it.
  const [cursor, setCursor] = useState<{ t: number; track: number } | null>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  /** A label being drawn or dragged, before it is committed as one change. */
  const [draft, setDraft] = useState<{ id: string | null; track: number; onset: number; offset: number } | null>(null);
  const [lastType, setLastType] = useState("unknown");

  const timeAt = (e: React.PointerEvent | React.MouseEvent, el: HTMLElement) => view.t0 + (e.clientX - el.getBoundingClientRect().left) * spp;
  const stageXY = (e: React.PointerEvent | React.MouseEvent) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(8, e.clientX - r.left + 12), r.width - 320), y: Math.min(Math.max(8, e.clientY - r.top + 12), r.height - 230) };
  };
  const micOf = useCallback((track: number) => session.channels.find((c) => c.track === track)?.mic ?? `ch${track}`, [session.channels]);

  const openNote = (note: Note, at: { x: number; y: number }) => {
    const t = note.target;
    const title = t.kind === "session" ? "Session note" : t.kind === "label" ? `Note on ${t.label.text || "label"} · ${micOf(t.label.track)}` : `Note · ${micOf(t.track)} ${formatTime(t.time, 2)}`;
    setNoteDraft({ id: note.id, target: note.target, text: note.text, title, ...at });
  };
  const newNote = (target: NoteTarget, title: string, at: { x: number; y: number }) => setNoteDraft({ id: null, target, text: "", title, ...at });
  /** A note on a label: its first note if it has one, else a new one. */
  const noteOnLabel = (l: Label, at: { x: number; y: number }) => {
    const existing = rv.review.notes.find((n) => n.target.kind === "label" && n.target.labelId === l.id && n.target.labels.startsWith(`${editKey}|`));
    if (existing) openNote(existing, at);
    else newNote({ kind: "label", labelId: l.id, labels: labelsKey, label: { track: l.track, onset: l.onset, offset: l.offset, text: l.text } }, `Note on ${l.text || "label"} · ${micOf(l.track)}`, at);
  };
  const saveNote = (text: string) => {
    const d = noteDraft;
    if (!d) return;
    const clean = text.trim();
    if (d.id) rv.apply((r) => (clean ? updateNote(r, d.id!, { text: clean }, rv.stamp()) : deleteNote(r, d.id!)));
    else if (clean) rv.apply((r) => addNote(r, d.target, clean, rv.stamp()).review);
    setNoteDraft(null);
  };

  // Pointer on a track. View: drag pans, a click places the playhead. Annotate: a click leaves a note.
  // Edit: a drag draws a label, a click places the playhead. The middle button pans in every mode.
  const drag = useRef<Drag | null>(null);
  const onTrackDown = (e: React.PointerEvent, track: number) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 0 && mode === "edit" && !(isFocus && track !== focusTrack)) drag.current = { kind: "draw", track, x: e.clientX, t: timeAt(e, e.currentTarget as HTMLElement), moved: false };
    else drag.current = { kind: "pan", x: e.clientX, t0: view.t0, moved: false };
    if (e.button === 1) e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onTrackMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.kind === "label") return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.kind === "pan") moveTo(d.t0 - dx * spp);
    else setDraft({ id: null, track: d.track, onset: Math.min(d.t, d.t + dx * spp), offset: Math.max(d.t, d.t + dx * spp) });
  };
  /** `mini`: a row of the stack under the focused mic, where a click switches to that mic. */
  const onTrackUp = (e: React.PointerEvent, track: number, mini: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.kind === "label") return;
    const el = e.currentTarget as HTMLElement;
    if (d.kind === "draw" && d.moved && draft) {
      // The new label's id is the edited track's next one.
      const nextId = `m${rv.review.tracks[editKey]?.nextId ?? 1}`;
      const shape = { track, onset: Math.max(0, draft.onset), offset: Math.max(draft.onset + MIN_LABEL, draft.offset), text: lastType };
      rv.apply((r) => addLabel(r, editKey, shape, rv.stamp()).review);
      setSelected(nextId);
      setDraft(null);
      return;
    }
    setDraft(null);
    if (d.moved) return;
    if (mini && isFocus) return setFocusTrack(track);
    const t = timeAt(e, el);
    if (mode === "annotate" && e.button === 0) {
      const y = Math.min(1, Math.max(0, (e.clientY - el.getBoundingClientRect().top) / el.getBoundingClientRect().height));
      newNote({ kind: "spot", track, time: t, y }, `Note · ${micOf(track)} ${formatTime(t, 2)}`, stageXY(e));
      return;
    }
    if (e.button === 0) {
      setCursor({ t: Math.max(0, t), track });
      setSelected(null);
    }
  };

  // Pointer on a label. Edit mode: drag the middle to move it, an edge to resize it; right-click deletes.
  const onLabelDown = (e: React.PointerEvent, l: Label) => {
    e.stopPropagation();
    if (e.button !== 0 || mode !== "edit" || !usingEdited) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    const zone = r.width >= 3 * EDGE && x <= EDGE ? "onset" : r.width >= 3 * EDGE && x >= r.width - EDGE ? "offset" : "move";
    drag.current = { kind: "label", id: l.id, track: l.track, zone, x: e.clientX, onset: l.onset, offset: l.offset, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onLabelMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.kind !== "label") return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 2) d.moved = true;
    if (!d.moved) return;
    const dt = dx * spp;
    let { onset, offset } = d;
    if (d.zone === "move") {
      const shift = Math.max(-onset, Math.min(duration - offset, dt));
      onset += shift;
      offset += shift;
    } else if (d.zone === "onset") onset = Math.max(0, Math.min(offset - MIN_LABEL, onset + dt));
    else offset = Math.min(duration, Math.max(onset + MIN_LABEL, offset + dt));
    setDraft({ id: d.id, track: d.track, onset, offset });
  };
  const onLabelUp = (l: Label) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.kind !== "label") return;
    if (d.moved && draft?.id === l.id) rv.apply((r) => updateLabel(r, editKey, l.id, { onset: draft.onset, offset: draft.offset }, rv.stamp()));
    setDraft(null);
    setSelected(l.id);
  };
  const onLabelClick = (e: React.MouseEvent, l: Label) => {
    if (mode === "edit") return;
    if (mode === "annotate") noteOnLabel(l, stageXY(e));
    else setSelected(l.id);
  };
  const removeLabel = useCallback(
    (id: string) => {
      rv.apply((r) => deleteLabel(r, editKey, id, rv.stamp()));
      setSelected((s) => (s === id ? null : s));
    },
    [rv, editKey]
  );
  const setType = useCallback(
    (id: string, text: string) => {
      rv.apply((r) => updateLabel(r, editKey, id, { text }, rv.stamp()));
      setLastType(text);
    },
    [rv, editKey]
  );

  // Playback of one channel, a few seconds at a time, with a playhead. `until` stops it (a label's end).
  const [playing, setPlaying] = useState<{ t: number; track: number; free: boolean } | null>(null);
  const audio = useRef<{ ctx: AudioContext | null; nodes: AudioBufferSourceNode[]; raf: number; token: number }>({ ctx: null, nodes: [], raf: 0, token: 0 });
  const stop = useCallback(() => {
    const a = audio.current;
    a.token++;
    for (const n of a.nodes) n.stop();
    a.nodes = [];
    cancelAnimationFrame(a.raf);
    setPlaying(null);
  }, []);
  useEffect(() => stop, [stop]);
  const playRange = useCallback(
    async (track: number, t0: number, until: number, free: boolean) => {
      stop();
      const ch = session.channels.find((c) => c.track === track);
      if (!ch?.info) return;
      const a = audio.current;
      const token = a.token;
      a.ctx ??= new AudioContext();
      const ctx = a.ctx;
      if (ctx.state === "suspended") await ctx.resume();
      const from = Math.max(0, t0);
      const end = Math.min(until, ch.info.duration);
      const path = pathOf(ch);
      let readTo = from;
      let reading = false;
      let startedAt = 0;
      const readMore = async () => {
        if (reading || readTo >= end) return;
        reading = true;
        const t1 = Math.min(end, readTo + CHUNK);
        const samples = await source.audio(path, ch.fileChannel, readTo, t1);
        reading = false;
        if (a.token !== token || !samples.length) return;
        const buf = ctx.createBuffer(1, samples.length, ch.info!.sampleRate);
        buf.copyToChannel(samples, 0);
        const node = ctx.createBufferSource();
        node.buffer = buf;
        node.connect(ctx.destination);
        if (!startedAt) startedAt = ctx.currentTime + 0.03;
        node.start(Math.max(ctx.currentTime, startedAt + (readTo - from)));
        a.nodes.push(node);
        readTo = t1;
      };
      await readMore();
      if (a.token !== token || !startedAt) return;
      const tick = () => {
        if (a.token !== token) return;
        const t = from + Math.max(0, ctx.currentTime - startedAt);
        if (t >= end) return stop();
        if (readTo - t < AHEAD) void readMore();
        setPlaying({ track, t, free });
        a.raf = requestAnimationFrame(tick);
      };
      tick();
    },
    [session.channels, source, stop, pathOf]
  );
  const play = useCallback((track: number, t0: number, t1: number) => playRange(track, t0, t1, false), [playRange]);
  const playCursor = useCallback(() => {
    if (playing?.free) return stop();
    if (cursor) void playRange(cursor.track, cursor.t, Infinity, true);
  }, [playing, cursor, playRange, stop]);
  // Free playback keeps the playhead in view.
  useEffect(() => {
    if (!playing?.free) return;
    const span = viewEnd - view.t0;
    if (playing.t > viewEnd - span * 0.02 || playing.t < view.t0) moveTo(playing.t - span * 0.1);
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Previous / next label, in time across all channels.
  const step = useCallback(
    (dir: 1 | -1) => {
      const ls = labels;
      if (!ls.length) return;
      let i = selectedLabel ? ls.indexOf(selectedLabel) + dir : dir > 0 ? ls.findIndex((l) => l.onset >= view.t0) : ls.length - 1;
      i = Math.max(0, Math.min(ls.length - 1, i < 0 ? 0 : i));
      const l = ls[i];
      setSelected(l.id);
      if (l.onset < view.t0 || l.offset > viewEnd) moveTo(l.onset - (viewEnd - view.t0) * 0.3);
    },
    [labels, selectedLabel, view.t0, viewEnd, moveTo]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")) {
        e.preventDefault();
        if (k === "y" || e.shiftKey) rv.redo();
        else rv.undo();
        return;
      }
      if (e.key === "Escape") {
        if (noteDraft) setNoteDraft(null);
        else if (playing) stop();
        else if (selected) setSelected(null);
        else if (focusTrack !== null) setFocusTrack(null);
        else if (sortTrack !== null) setSortTrack(null);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (e.key === " ") {
        e.preventDefault();
        if (playing) stop();
        else if (selectedLabel) void play(selectedLabel.track, selectedLabel.onset - 0.15, selectedLabel.offset + 0.15);
        else playCursor();
      } else if (plain && mode === "edit" && selectedEdited && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        removeLabel(selectedEdited.id);
      } else if (plain && mode === "edit" && selectedEdited && TYPE_KEYS.some((x) => x.key === k)) {
        e.preventDefault();
        setType(selectedEdited.id, TYPE_KEYS.find((x) => x.key === k)!.type);
      } else if (plain && k === "1") setMode("view");
      else if (plain && k === "2") setMode("annotate");
      else if (plain && k === "3") setMode("edit");
      else if (plain && k === "f" && selectedLabel) {
        setFocusTrack(selectedLabel.track);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing, selected, selectedLabel, selectedEdited, focusTrack, sortTrack, step, play, playCursor, stop, rv, mode, noteDraft, removeLabel, setType, setMode]);

  const ticks = useMemo(() => {
    if (width <= 0) return [];
    const st = tickStep(spp);
    const out: { x: number; text: string }[] = [];
    for (let t = Math.ceil(view.t0 / st) * st; t <= viewEnd; t += st) out.push({ x: (t - view.t0) / spp, text: formatTime(t, st < 1 ? (st < 0.1 ? 2 : 1) : 0) });
    return out;
  }, [view.t0, viewEnd, spp, width]);

  const focal = session.channels.find((c) => c.track === sortTrack);
  const focalPlace = focal ? placeOf(focal) : undefined;
  const legend = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of labels) {
      if (l.onset > viewEnd || l.offset < view.t0) continue;
      const k = l.text || "untyped";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [labels, view.t0, viewEnd]);

  const visibleRow = (top: number, h: number) => top + h >= scroll.top - 50 && top <= scroll.top + scroll.height + 50;

  const renderLabels = (track: number, h: number, big: boolean) => {
    const shown = (labelsByTrack.get(track) ?? []).map((l) => (draft?.id === l.id ? { ...l, onset: draft.onset, offset: draft.offset } : l));
    const lanes = lanesByTrack.get(track);
    if (draft && draft.id === null && draft.track === track) shown.push({ id: "draft", track, onset: draft.onset, offset: draft.offset, text: lastType, fields: {} });
    return shown
      .filter((l) => l.offset >= view.t0 && l.onset <= viewEnd)
      .map((l) => {
        const c = labelColour(l.text);
        const on = l.id === selected || l.id === "draft";
        const left = (l.onset - view.t0) / spp;
        const w = Math.max(3, (l.offset - l.onset) / spp);
        // Lane 0 at the bottom, where the pills have always been; later lanes stack above it.
        const { lane, of } = lanes?.get(l.id) ?? { lane: 0, of: 1 };
        const laneH = h / of;
        const top = (of - 1 - lane) * laneH;
        const showText = laneH >= 26 && l.text;
        return (
          <button
            key={l.id}
            type="button"
            className={`label${on ? " on" : ""}${big && laneH >= 52 ? " big" : ""}${laneH < 26 ? " tiny" : ""}${l.fields.source === "uncertain" ? " uncertain" : ""}${mode === "edit" ? " editable" : ""}`}
            style={{ left, width: w, top, height: laneH, ["--c" as string]: c }}
            aria-label={`${l.text || "label"} at ${formatTime(l.onset)}`}
            onPointerDown={(e) => onLabelDown(e, l)}
            onPointerMove={onLabelMove}
            onPointerUp={() => onLabelUp(l)}
            onClick={(e) => onLabelClick(e, l)}
            onDoubleClick={() => mode !== "edit" && void play(l.track, l.onset - 0.15, l.offset + 0.15)}
            onContextMenu={(e) => {
              if (mode !== "edit" || !usingEdited) return;
              e.preventDefault();
              removeLabel(l.id);
            }}
          >
            <span className="label-pill" />
            {showText && <span className="label-text">{l.text}</span>}
          </button>
        );
      });
  };

  // Notes on the tracks: a bubble where it was left, or at the start of the label it is about.
  const notesByTrack = useMemo(() => {
    const m = new Map<number, { note: Note; t: number; y: number | null }[]>();
    const byId = new Map(labels.map((l) => [l.id, l]));
    for (const n of rv.review.notes) {
      const t = n.target;
      let at: { track: number; t: number; y: number | null } | null = null;
      if (t.kind === "spot") at = { track: t.track, t: t.time, y: t.y };
      else if (t.kind === "label" && t.labels.startsWith(`${editKey}|`)) {
        const l = byId.get(t.labelId) ?? t.label;
        at = { track: l.track, t: l.onset, y: null };
      }
      if (!at) continue;
      if (!m.has(at.track)) m.set(at.track, []);
      m.get(at.track)!.push({ note: n, t: at.t, y: at.y });
    }
    return m;
  }, [rv.review.notes, labels, editKey]);
  const renderNotes = (track: number, h: number) =>
    (notesByTrack.get(track) ?? [])
      .filter((n) => n.t >= view.t0 - 2 * spp * 160 && n.t <= viewEnd)
      .map(({ note, t, y }) => (
        <button
          key={note.id}
          type="button"
          className={`note-bubble${y === null ? " on-label" : ""}${h < 30 ? " small" : ""}`}
          style={{ left: (t - view.t0) / spp, top: y === null ? 2 : Math.min(h - 18, Math.max(0, y * h - 9)) }}
          title={`${note.text}\n— ${note.author}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => openNote(note, stageXY(e))}
        >
          {h >= 30 ? <span className="note-bubble-text">{note.text}</span> : <Icon name="note" size={10} />}
        </button>
      ));
  const cursorX = cursor ? (cursor.t - view.t0) / spp : null;
  const renderCursor = (track: number) => (cursorX !== null && cursorX >= 0 && cursorX <= width ? <span className={`cursor-line${cursor!.track === track ? " mine" : ""}`} style={{ left: cursorX }} /> : null);

  const freqTicks = [20000, 15000, 10000, 5000].filter((f) => f < spec.fmax);
  const playheadX = playing ? (playing.t - view.t0) / spp : null;
  const trackClass = `track mode-${mode}`;
  const sel = selectedLabel;
  const selChannel = sel ? session.channels.find((c) => c.track === sel.track) : undefined;

  return (
    <main className="viewer">
      {settings.showMap && width > 0 && (
        <section className="panel map-panel">
          <div className="panel-head">
            <span className="strong">Session map</span>
            <span className="muted small">{labels.length} labels on {session.channels.length} mics · click or drag to move</span>
            <button type="button" className="icon-btn small push" aria-label="Hide session map" onClick={() => onSettings({ showMap: false })}>
              <Icon name="close" size={13} />
            </button>
          </div>
          <div className="map-row" style={{ paddingRight: gutter }}>
            <div className="map-rail mono small muted">
              <span>{ordered[0]?.mic}</span>
              <span>{ordered[ordered.length - 1]?.mic}</span>
            </div>
            <SessionMap
              width={width}
              duration={duration}
              tracks={ordered.map((c) => c.track)}
              labels={labels}
              viewStart={view.t0}
              viewEnd={viewEnd}
              onJump={(c) => moveTo(c - (viewEnd - view.t0) / 2)}
            />
          </div>
        </section>
      )}

      {sortTrack !== null && (
        <div className="sort-banner">
          <Icon name="target" size={14} />
          {micMap && focal ? (
            <span>
              Sorted by distance from <strong className="mono">{focal.mic}</strong>
              {focalPlace ? ` · ${describePlace(focalPlace)}${focalPlace.monkeys.length ? ` (${focalPlace.monkeys.join(", ")})` : ""}` : " · not on the mic map"}. Nearest mics sit just above and below it.
              <span className="faint"> Mic map {micMap.date}, room {micMap.room}</span>
            </span>
          ) : (
            <span>
              {micMapNote ?? "No mic map loaded."}{" "}
              <button type="button" className="link-btn" onClick={onChooseMicMapFolder}>
                Choose mic map folder
              </button>
            </span>
          )}
          <button type="button" className="ghost-btn bordered push" onClick={() => setSortTrack(null)}>
            Restore order
          </button>
        </div>
      )}

      <ModeBar
        mode={mode}
        onMode={setMode}
        review={rv}
        edited={edited}
        showEdited={showEdited}
        onShowEdited={setShowEdited}
        cursor={cursor ? { t: cursor.t, mic: micOf(cursor.track) } : null}
        playingFree={!!playing?.free}
        onPlayCursor={playCursor}
        panel={panel}
        onPanel={() => setPanel((p) => !p)}
        noteCount={rv.review.notes.length}
      />

      <div className="axis-row" style={{ paddingRight: gutter + (panel ? PANEL_W : 0) }}>
        <div className="rail-head muted small" style={{ width: RAIL }}>
          {isFocus ? "Focused mic" : "Mic"}
        </div>
        <div className="axis" ref={axisRef} title="Click to place the playhead" onPointerDown={(e) => setCursor({ t: Math.max(0, timeAt(e, e.currentTarget)), track: cursor?.track ?? focusTrack ?? ordered[0]?.track ?? 1 })}>
          {cursorX !== null && cursorX >= 0 && cursorX <= width && <span className="axis-cursor" style={{ left: cursorX }} />}
          {ticks.map((t) => (
            <span key={t.x} className={`tick mono${t.x < 24 ? " first" : ""}`} style={{ left: t.x }}>
              {t.text}
            </span>
          ))}
        </div>
      </div>

      <div className="stage-row">
      <div className="stage" ref={stageRef}>
        <div
          className="stack"
          ref={scrollRef}
          onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        >
          {isFocus &&
            (() => {
              const ch = session.channels.find((c) => c.track === focusTrack)!;
              const i = session.channels.indexOf(ch);
              const place = placeOf(ch);
              return (
                <div className="focus-row" style={{ height: focusH }}>
                  <div className="focus-rail" style={{ width: RAIL }}>
                    <button type="button" className="ghost-btn bordered" onClick={() => setFocusTrack(null)}>
                      <Icon name="chevronLeft" size={13} /> All channels
                    </button>
                    <span className="mono focus-name">{ch.mic}</span>
                    <span className="small muted">
                      Track {ch.track} · {(labelsByTrack.get(ch.track) ?? []).length} labels
                    </span>
                    {place && (
                      <span className="small muted">
                        {describePlace(place)}
                        {place.monkeys.length ? ` · ${place.monkeys.join(", ")}` : ""}
                      </span>
                    )}
                    <span className="row-gap">
                      <button type="button" className="icon-btn small" aria-label="Previous mic" onClick={() => setFocusTrack(session.channels[(i + session.channels.length - 1) % session.channels.length].track)}>
                        <Icon name="chevronUp" size={14} />
                      </button>
                      <button type="button" className="icon-btn small" aria-label="Next mic" onClick={() => setFocusTrack(session.channels[(i + 1) % session.channels.length].track)}>
                        <Icon name="chevronDown" size={14} />
                      </button>
                    </span>
                  </div>
                  <div className={trackClass} onPointerDown={(e) => onTrackDown(e, ch.track)} onPointerMove={onTrackMove} onPointerUp={(e) => onTrackUp(e, ch.track, false)} onContextMenu={(e) => mode === "edit" && e.preventDefault()}>
                    <ChannelCanvas cache={cache} path={pathOf(ch)} fileChannel={ch.fileChannel} width={width} height={focusH} t0={view.t0} zoom={view.zoom} duration={ch.info?.duration ?? duration} spec={spec} version={version} visible />
                    {freqTicks.map((f) => (
                      <span key={f} className="freq-tick mono" style={{ top: `${(1 - f / spec.fmax) * 100}%` }}>
                        {f / 1000} kHz
                      </span>
                    ))}
                    {renderLabels(ch.track, focusH, true)}
                    {renderNotes(ch.track, focusH)}
                    {renderCursor(ch.track)}
                    {playheadX !== null && playing?.track === ch.track && <span className="playhead" style={{ left: playheadX }} />}
                  </div>
                </div>
              );
            })()}

          {ordered.map((ch, i) => {
            const top = listTop + i * (rowH + GAP);
            const visible = visibleRow(top, rowH);
            const place = placeOf(ch);
            const isFocal = ch.track === sortTrack;
            const cur = ch.track === focusTrack;
            const count = (labelsByTrack.get(ch.track) ?? []).length;
            const dist = focalPlace && place && !isFocal && sortTrack !== null ? `${Math.round(distance(focalPlace, place))} in` : null;
            return (
              <div key={ch.track} className={`row${cur ? " current" : ""}${isFocal ? " focal" : ""}`} style={{ height: rowH }}>
                <div className="rail" style={{ width: RAIL }}>
                  <button type="button" className="rail-main" onClick={() => setFocusTrack(ch.track)} title={ch.file}>
                    <span className="rail-line">
                      <span className="mono rail-name">{ch.mic}</span>
                      <span className="mono rail-count">{isFocal ? "focal" : dist ?? count}</span>
                    </span>
                    {rowH >= 30 && <span className="rail-who">{place ? `${describePlace(place)} · ${place.monkeys.join(", ") || "empty"}` : ch.error ? "Can't read this file" : `${session.catalog ? "Channel" : "Track"} ${ch.track}`}</span>}
                  </button>
                  {!isFocus && rowH >= 22 && (
                    <>
                      {!session.catalog && <button type="button" className={`icon-btn tiny${isFocal ? " active" : ""}`} aria-label={`Sort mics around ${ch.mic}`} title="Sort the other mics around this one" onClick={() => setSortTrack(isFocal ? null : ch.track)}>
                        <Icon name="target" size={13} />
                      </button>}
                      <button type="button" className="icon-btn tiny" aria-label={`Focus ${ch.mic}`} title="Focus this mic" onClick={() => setFocusTrack(ch.track)}>
                        <Icon name="expand" size={13} />
                      </button>
                    </>
                  )}
                </div>
                <div className={trackClass} onPointerDown={(e) => onTrackDown(e, ch.track)} onPointerMove={onTrackMove} onPointerUp={(e) => onTrackUp(e, ch.track, isFocus)} onContextMenu={(e) => mode === "edit" && e.preventDefault()}>
                  <ChannelCanvas cache={cache} path={pathOf(ch)} fileChannel={ch.fileChannel} width={width} height={rowH} t0={view.t0} zoom={view.zoom} duration={ch.info?.duration ?? duration} spec={spec} version={version} visible={visible && !!ch.info} />
                  {rowH >= 140 &&
                    freqTicks.map((f) => (
                      <span key={f} className="freq-tick mono" style={{ top: `${(1 - f / spec.fmax) * 100}%` }}>
                        {f / 1000} kHz
                      </span>
                    ))}
                  {visible && renderLabels(ch.track, rowH, rowH >= 52)}
                  {visible && !isFocus && renderNotes(ch.track, rowH)}
                  {visible && renderCursor(ch.track)}
                  {playheadX !== null && playing?.track === ch.track && <span className="playhead" style={{ left: playheadX }} />}
                </div>
              </div>
            );
          })}
        </div>

        {sel && (
          <div className="card label-card">
            <div className="card-head">
              <span className="card-title">
                <span className="swatch" style={{ background: labelColour(sel.text) }} />
                {sel.text || "Untyped label"}
              </span>
              <button type="button" className="icon-btn small" aria-label="Close" onClick={() => setSelected(null)}>
                <Icon name="close" size={14} />
              </button>
            </div>
            <dl className="facts">
              <dt>Channel</dt>
              <dd className="mono">
                {selChannel?.mic ?? "?"}
                {sel.combinedChannel !== undefined ? ` · combined ch ${sel.combinedChannel}` : ` · ch${String(sel.track).padStart(2, "0")}`}
              </dd>
              <dt>Onset</dt>
              <dd className="mono">{formatTime(sel.onset, 3)}</dd>
              <dt>Offset</dt>
              <dd className="mono">{formatTime(sel.offset, 3)}</dd>
              <dt>Duration</dt>
              <dd className="mono">{Math.round((sel.offset - sel.onset) * 1000)} ms</dd>
              {Object.entries(sel.fields)
                .filter(([k]) => k !== "ch")
                .map(([k, v]) => (
                  <FieldRow key={k} name={k} value={v} />
                ))}
              {usingEdited && selectedEdited && mode !== "edit" && (
                <>
                  <dt>Edited</dt>
                  <dd>{labelProvenance(selectedEdited)}</dd>
                </>
              )}
              {sel.fmin !== undefined && (
                <>
                  <dt>Band</dt>
                  <dd className="mono">
                    {(sel.fmin / 1000).toFixed(1)}–{((sel.fmax ?? 0) / 1000).toFixed(1)} kHz
                  </dd>
                </>
              )}
            </dl>
            {mode === "edit" && selectedEdited && edited && <LabelEditBox label={selectedEdited} track={edited} onType={(t) => setType(selectedEdited.id, t)} onDelete={() => removeLabel(selectedEdited.id)} />}
            <div className="card-actions">
              <button type="button" className="link-btn accent" onClick={() => (playing ? stop() : void play(sel.track, sel.onset - 0.15, sel.offset + 0.15))}>
                {playing ? "Stop" : "Play"}
              </button>
              <button type="button" className="link-btn" onClick={() => setFocusTrack(sel.track)}>
                Focus mic
              </button>
              <button type="button" className="link-btn" onClick={() => step(-1)}>
                Previous
              </button>
              <button type="button" className="link-btn" onClick={() => step(1)}>
                Next
              </button>
              <button type="button" className="link-btn" onClick={(e) => noteOnLabel(sel, stageXY(e))}>
                Note
              </button>
            </div>
          </div>
        )}

        {noteDraft && (
          <NoteEditor
            key={`${noteDraft.id ?? "new"}-${noteDraft.x}-${noteDraft.y}`}
            draft={noteDraft}
            note={noteDraft.id ? rv.review.notes.find((n) => n.id === noteDraft.id) : undefined}
            onSave={saveNote}
            onDelete={() => {
              if (noteDraft.id) rv.apply((r) => deleteNote(r, noteDraft.id!));
              setNoteDraft(null);
            }}
            onClose={() => setNoteDraft(null)}
          />
        )}
      </div>
      {panel && (
        <ReviewPanel
          review={rv}
          edited={edited}
          micOf={micOf}
          onJump={(track, t, id) => {
            moveTo(t - (viewEnd - view.t0) * 0.3);
            if (id) setSelected(id);
            setCursor({ t, track });
          }}
          onOpenNote={(n) => {
            const t = n.target.kind === "spot" ? n.target.time : n.target.kind === "label" ? n.target.label.onset : view.t0;
            moveTo(t - (viewEnd - view.t0) * 0.3);
            openNote(n, { x: 24, y: 24 });
          }}
          onClose={() => setPanel(false)}
        />
      )}
      </div>

      <footer className="legend">
        {legend.map(([text, n]) => (
          <span key={text} className="legend-item">
            <span className="swatch" style={{ background: labelColour(text) }} />
            {text} <span className="mono muted">{n}</span>
          </span>
        ))}
        {copies && (
          <span className="small">
            Denoised: short calls during bumps can be missing.
            {copies.size < session.channels.length && ` ${session.channels.length - copies.size} mics have no denoised copy and show the original.`}
          </span>
        )}
        {rv.error && <span className="small error-text">{rv.error}</span>}
        <span className="muted push small">
          {mode !== "view" ? modeHint(mode) + (mode === "edit" ? " · " + TYPE_KEYS.map((k) => `${k.key.toUpperCase()} ${k.type}`).join(", ") : "") : isFocus ? "Click a row to switch mics · Esc goes back" : "Scroll to move · Alt+scroll to zoom · Shift+scroll for rows · click to place the playhead · ←/→ next label · Space plays it, or from the playhead" + (session.labelSets.length > 1 ? " · [ ] label set" : "") + (session.denoised ? " · D denoised" : "")}
        </span>
      </footer>
    </main>
  );
}
