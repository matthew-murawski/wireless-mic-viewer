/** Time and zoom arithmetic shared by the stack, the tiles and the session map. */

/** Width of one spectrogram tile, in CSS pixels at its zoom level. */
export const TILE_PX = 512;
export const MIN_ZOOM = 0;
export const MAX_ZOOM = 26;

/** Seconds per pixel at a zoom level. Each step is a factor of √2. */
export function secondsPerPixel(zoom: number): number {
  return 0.0005 * Math.pow(2, zoom / 2);
}

/** The zoom level that shows about `seconds` across `width` pixels. */
export function zoomFor(seconds: number, width: number): number {
  const z = Math.round(2 * Math.log2(seconds / width / 0.0005));
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export interface TileSlot {
  index: number;
  t0: number;
  t1: number;
}

/** The tiles that cover `[t0, t0 + width·spp]` at this zoom. */
export function visibleTiles(t0: number, width: number, zoom: number, duration: number): TileSlot[] {
  const spp = secondsPerPixel(zoom);
  const span = TILE_PX * spp;
  const first = Math.max(0, Math.floor(t0 / span));
  const last = Math.floor(Math.min(duration, t0 + width * spp) / span);
  const out: TileSlot[] = [];
  for (let i = first; i <= last; i++) out.push({ index: i, t0: i * span, t1: (i + 1) * span });
  return out;
}

/** Tile height for a row of this many device pixels: a power of two, so few sizes are cached. */
export function heightBucket(devicePx: number, max = 1024): number {
  let h = 32;
  while (h < devicePx && h < max) h *= 2;
  return h;
}

/** Keeps the view inside the recording. */
export function clampStart(t0: number, width: number, zoom: number, duration: number): number {
  const span = width * secondsPerPixel(zoom);
  return Math.max(0, Math.min(t0, Math.max(0, duration - span * 0.5)));
}

export function formatTime(t: number, decimals = 1): string {
  const sign = t < 0 ? "-" : "";
  const a = Math.abs(t);
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const s = a - h * 3600 - m * 60;
  const ss = s.toFixed(decimals).padStart(decimals ? decimals + 3 : 2, "0");
  return h ? `${sign}${h}:${String(m).padStart(2, "0")}:${ss}` : `${sign}${m}:${ss}`;
}

/** A tick step that gives about one label per `pxPerTick` pixels. */
export function tickStep(spp: number, pxPerTick = 110): number {
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const want = spp * pxPerTick;
  return steps.find((s) => s >= want) ?? 3600;
}

/** Call type colours from call-detector, so a phee looks the same in every tool. */
const TYPE_COLOURS: Record<string, string> = {
  phee: "#e2b44c",
  trill: "#5b9ff0",
  twitter: "#3db8a5",
  tw: "#3db8a5",
  trillphee: "#a48ced",
  tsik: "#ec8467",
  cry: "#de7fb1",
  other: "#a9afb7",
  unknown: "#6d7787",
  "sd-peep": "#86c26b",
  sd: "#86c26b",
  "sd peep": "#86c26b",
  egg: "#b98a5e",
  tse: "#8fd0e3",
  rejected: "#7d838c"
};
export const UNTYPED_COLOUR = "#dfe3e8";

export function labelColour(text: string): string {
  const key = text.trim().toLowerCase().replace(/\?$/, "").replace(/[- ]string$/, "").replace("trill-phee", "trillphee");
  return TYPE_COLOURS[key] ?? UNTYPED_COLOUR;
}

/**
 * Lanes for labels that overlap in time on one channel (a call and a background call over it), so
 * each is drawn in its own strip: lane 0 for the first, the next free lane for each one that starts
 * before an earlier one has ended. Only labels in a run of overlaps share the height; a label that
 * overlaps nothing keeps the whole row. Returns each label's lane and the lanes in its run.
 */
export function labelLanes<T extends { id: string; onset: number; offset: number }>(labels: T[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  let run: { id: string; lane: number }[] = [];
  let ends: number[] = [];
  let runEnd = -Infinity;
  const close = () => {
    for (const r of run) out.set(r.id, { lane: r.lane, of: ends.length });
    run = [];
    ends = [];
  };
  for (const l of [...labels].sort((a, b) => a.onset - b.onset || a.offset - b.offset)) {
    if (l.onset >= runEnd) close();
    let i = ends.findIndex((end) => end <= l.onset);
    if (i < 0) i = ends.push(l.offset) - 1;
    else ends[i] = l.offset;
    run.push({ id: l.id, lane: i });
    runEnd = Math.max(runEnd, l.offset);
  }
  close();
  return out;
}
