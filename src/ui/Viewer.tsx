import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { TileCache } from "../app/tiles";
import type { MicMap, Session, SessionChannel } from "../app/useSession";
import { describePlace, distance, proximityOrder } from "../domain/micmap";
import type { DisplaySettings } from "../domain/roseus";
import type { Label } from "../domain/session";
import { clampStart, formatTime, labelColour, MAX_ZOOM, MIN_ZOOM, secondsPerPixel, tickStep, zoomFor } from "../domain/view";
import type { Source } from "../storage/source";
import { ChannelCanvas, type SpecSettings } from "./ChannelCanvas";
import { Icon } from "./Icon";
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
    for (const l of session.labels) {
      if (!m.has(l.track)) m.set(l.track, []);
      m.get(l.track)!.push(l);
    }
    return m;
  }, [session.labels]);
  const selectedLabel = session.labels.find((l) => l.id === selected) ?? null;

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

  // Drag on a spectrogram pans in time; a click without a drag clears the selection.
  const drag = useRef<{ x: number; t0: number; moved: boolean } | null>(null);
  const onPanStart = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, t0: view.t0, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPanMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 3) d.moved = true;
    if (d.moved) moveTo(d.t0 - dx * spp);
  };
  /** A click without a drag clears the selection; in focus mode, a click on a mini row focuses that mic. */
  const onPanEnd = (track: number | null) => {
    if (drag.current && !drag.current.moved) {
      if (track !== null && focusTrack !== null) setFocusTrack(track);
      else setSelected(null);
    }
    drag.current = null;
  };

  // Playback of a label on its own channel, with a playhead.
  const [playing, setPlaying] = useState<{ t: number; track: number } | null>(null);
  const audio = useRef<{ ctx: AudioContext; node: AudioBufferSourceNode | null; raf: number }>({ ctx: null as unknown as AudioContext, node: null, raf: 0 });
  const stop = useCallback(() => {
    const a = audio.current;
    a.node?.stop();
    a.node = null;
    cancelAnimationFrame(a.raf);
    setPlaying(null);
  }, []);
  const play = useCallback(
    async (track: number, t0: number, t1: number) => {
      stop();
      const ch = session.channels.find((c) => c.track === track);
      if (!ch?.info) return;
      const a = audio.current;
      a.ctx ??= new AudioContext();
      const from = Math.max(0, t0);
      const samples = await source.audio(pathOf(ch), ch.fileChannel, from, t1);
      if (!samples.length) return;
      const buf = a.ctx.createBuffer(1, samples.length, ch.info.sampleRate);
      buf.copyToChannel(samples, 0);
      const node = a.ctx.createBufferSource();
      node.buffer = buf;
      node.connect(a.ctx.destination);
      const startedAt = a.ctx.currentTime;
      node.start();
      a.node = node;
      node.onended = () => a.node === node && stop();
      const tick = () => {
        setPlaying({ track, t: from + (a.ctx.currentTime - startedAt) });
        a.raf = requestAnimationFrame(tick);
      };
      tick();
    },
    [session.channels, source, stop, pathOf]
  );

  // Previous / next label, in time across all channels.
  const step = useCallback(
    (dir: 1 | -1) => {
      const ls = session.labels;
      if (!ls.length) return;
      let i = selectedLabel ? ls.indexOf(selectedLabel) + dir : dir > 0 ? ls.findIndex((l) => l.onset >= view.t0) : ls.length - 1;
      i = Math.max(0, Math.min(ls.length - 1, i < 0 ? 0 : i));
      const l = ls[i];
      setSelected(l.id);
      if (l.onset < view.t0 || l.offset > viewEnd) moveTo(l.onset - (viewEnd - view.t0) * 0.3);
    },
    [session.labels, selectedLabel, view.t0, viewEnd, moveTo]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "Escape") {
        if (playing) stop();
        else if (selected) setSelected(null);
        else if (focusTrack !== null) setFocusTrack(null);
        else if (sortTrack !== null) setSortTrack(null);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      } else if (e.key === " " && selectedLabel) {
        e.preventDefault();
        if (playing) stop();
        else void play(selectedLabel.track, selectedLabel.onset - 0.15, selectedLabel.offset + 0.15);
      } else if (e.key.toLowerCase() === "f" && selectedLabel) {
        setFocusTrack(selectedLabel.track);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing, selected, selectedLabel, focusTrack, sortTrack, step, play, stop]);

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
    for (const l of session.labels) {
      if (l.onset > viewEnd || l.offset < view.t0) continue;
      const k = l.text || "untyped";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [session.labels, view.t0, viewEnd]);

  const visibleRow = (top: number, h: number) => top + h >= scroll.top - 50 && top <= scroll.top + scroll.height + 50;

  const renderLabels = (track: number, h: number, big: boolean) =>
    (labelsByTrack.get(track) ?? [])
      .filter((l) => l.offset >= view.t0 && l.onset <= viewEnd)
      .map((l) => {
        const c = labelColour(l.text);
        const on = l.id === selected;
        const left = (l.onset - view.t0) / spp;
        const w = Math.max(3, (l.offset - l.onset) / spp);
        const showText = h >= 26 && l.text;
        return (
          <button
            key={l.id}
            type="button"
            className={`label${on ? " on" : ""}${big ? " big" : ""}${h < 26 ? " tiny" : ""}${l.fields.source === "uncertain" ? " uncertain" : ""}`}
            style={{ left, width: w, ["--c" as string]: c }}
            aria-label={`${l.text || "label"} at ${formatTime(l.onset)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setSelected(l.id)}
            onDoubleClick={() => void play(l.track, l.onset - 0.15, l.offset + 0.15)}
          >
            <span className="label-pill" />
            {showText && <span className="label-text">{l.text}</span>}
          </button>
        );
      });

  const freqTicks = [20000, 15000, 10000, 5000].filter((f) => f < spec.fmax);
  const playheadX = playing ? (playing.t - view.t0) / spp : null;
  const sel = selectedLabel;
  const selChannel = sel ? session.channels.find((c) => c.track === sel.track) : undefined;

  return (
    <main className="viewer">
      {settings.showMap && width > 0 && (
        <section className="panel map-panel">
          <div className="panel-head">
            <span className="strong">Session map</span>
            <span className="muted small">{session.labels.length} labels on {session.channels.length} mics · click or drag to move</span>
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
              labels={session.labels}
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

      <div className="axis-row" style={{ paddingRight: gutter }}>
        <div className="rail-head muted small" style={{ width: RAIL }}>
          {isFocus ? "Focused mic" : "Mic"}
        </div>
        <div className="axis" ref={axisRef}>
          {ticks.map((t) => (
            <span key={t.x} className={`tick mono${t.x < 24 ? " first" : ""}`} style={{ left: t.x }}>
              {t.text}
            </span>
          ))}
        </div>
      </div>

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
                  <div className="track" onPointerDown={onPanStart} onPointerMove={onPanMove} onPointerUp={() => onPanEnd(null)}>
                    <ChannelCanvas cache={cache} path={pathOf(ch)} fileChannel={ch.fileChannel} width={width} height={focusH} t0={view.t0} zoom={view.zoom} duration={ch.info?.duration ?? duration} spec={spec} version={version} visible />
                    {freqTicks.map((f) => (
                      <span key={f} className="freq-tick mono" style={{ top: `${(1 - f / spec.fmax) * 100}%` }}>
                        {f / 1000} kHz
                      </span>
                    ))}
                    {renderLabels(ch.track, focusH, true)}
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
                <div className="track" onPointerDown={onPanStart} onPointerMove={onPanMove} onPointerUp={() => onPanEnd(ch.track)}>
                  <ChannelCanvas cache={cache} path={pathOf(ch)} fileChannel={ch.fileChannel} width={width} height={rowH} t0={view.t0} zoom={view.zoom} duration={ch.info?.duration ?? duration} spec={spec} version={version} visible={visible && !!ch.info} />
                  {rowH >= 140 &&
                    freqTicks.map((f) => (
                      <span key={f} className="freq-tick mono" style={{ top: `${(1 - f / spec.fmax) * 100}%` }}>
                        {f / 1000} kHz
                      </span>
                    ))}
                  {visible && renderLabels(ch.track, rowH, rowH >= 52)}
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
              {sel.fmin !== undefined && (
                <>
                  <dt>Band</dt>
                  <dd className="mono">
                    {(sel.fmin / 1000).toFixed(1)}–{((sel.fmax ?? 0) / 1000).toFixed(1)} kHz
                  </dd>
                </>
              )}
            </dl>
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
            </div>
          </div>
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
        <span className="muted push small">
          {isFocus ? "Click a row to switch mics · Esc goes back" : "Scroll to move · Alt+scroll to zoom · Shift+scroll for rows · ←/→ next label · Space plays it" + (session.labelSets.length > 1 ? " · [ ] label set" : "") + (session.denoised ? " · D denoised" : "")}
        </span>
      </footer>
    </main>
  );
}
