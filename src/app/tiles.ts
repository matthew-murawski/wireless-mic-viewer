/**
 * Spectrogram tiles: fetched from the Rust side a few at a time, kept as raw level bytes, and
 * coloured into canvases with the current gain and range. Changing gain or range only re-colours.
 * The newest requests go first, and requests for tiles that have scrolled away are dropped.
 */
import { colourise, colourTable, type DisplaySettings } from "../domain/roseus";
import type { Source, TileRequest } from "../storage/source";

interface Entry {
  bytes: Uint8Array;
  width: number;
  height: number;
  canvas: HTMLCanvasElement | null;
  colouredWith: number;
  used: number;
}

interface Pending {
  key: string;
  path: string;
  req: TileRequest;
  wanted: number;
}

const MAX_IN_FLIGHT = 6;
const MAX_ENTRIES = 1200;

export class TileCache {
  private entries = new Map<string, Entry>();
  private queue: Pending[] = [];
  private inFlight = new Set<string>();
  private failed = new Set<string>();
  private listeners = new Set<() => void>();
  private table: Uint32Array;
  private tableVersion = 0;
  private generation = 0;
  private notifyScheduled = false;
  private clock = 0;

  constructor(private source: Source, settings: DisplaySettings) {
    this.table = colourTable(settings);
  }

  setDisplay(settings: DisplaySettings) {
    this.table = colourTable(settings);
    this.tableVersion++;
    this.notify();
  }

  /** Call when the view changes: requests queued before this and not asked for again are dropped. */
  newGeneration() {
    this.generation++;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The coloured tile, or null while it loads (it is then queued). */
  get(key: string, path: string, req: TileRequest): HTMLCanvasElement | null {
    const e = this.entries.get(key);
    if (e) {
      e.used = ++this.clock;
      if (!e.canvas || e.colouredWith !== this.tableVersion) this.colour(e);
      return e.canvas;
    }
    if (!this.inFlight.has(key) && !this.failed.has(key)) {
      const existing = this.queue.find((p) => p.key === key);
      if (existing) existing.wanted = this.generation;
      else this.queue.push({ key, path, req, wanted: this.generation });
      this.pump();
    }
    return null;
  }

  private colour(e: Entry) {
    const canvas = e.canvas ?? document.createElement("canvas");
    canvas.width = e.width;
    canvas.height = e.height;
    const ctx = canvas.getContext("2d")!;
    const img = ctx.createImageData(e.width, e.height);
    colourise(e.bytes, this.table, new Uint32Array(img.data.buffer));
    ctx.putImageData(img, 0, 0);
    e.canvas = canvas;
    e.colouredWith = this.tableVersion;
  }

  private pump() {
    // Drop what nobody asked for in this or the previous view, then serve the newest first.
    this.queue = this.queue.filter((p) => p.wanted >= this.generation - 1);
    while (this.inFlight.size < MAX_IN_FLIGHT && this.queue.length) {
      const next = this.queue.pop()!;
      this.inFlight.add(next.key);
      this.source
        .spectrogram(next.path, next.req)
        .then((bytes) => {
          this.entries.set(next.key, { bytes, width: next.req.width, height: next.req.height, canvas: null, colouredWith: -1, used: ++this.clock });
          this.evict();
        })
        .catch((err) => {
          console.error("spectrogram tile failed", next.key, err);
          this.failed.add(next.key);
        })
        .finally(() => {
          this.inFlight.delete(next.key);
          this.notify();
          this.pump();
        });
    }
  }

  private evict() {
    if (this.entries.size <= MAX_ENTRIES) return;
    const oldest = [...this.entries.entries()].sort((a, b) => a[1].used - b[1].used).slice(0, this.entries.size - MAX_ENTRIES);
    for (const [k] of oldest) this.entries.delete(k);
  }

  get loading(): number {
    return this.inFlight.size + this.queue.length;
  }

  private notify() {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    requestAnimationFrame(() => {
      this.notifyScheduled = false;
      this.listeners.forEach((fn) => fn());
    });
  }
}
