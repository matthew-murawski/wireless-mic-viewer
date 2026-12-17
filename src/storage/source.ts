/**
 * Everything the viewer reads from disk. The desktop app uses the Rust commands; a plain browser
 * (npm run dev) gets a made-up demo session so the interface can be worked on without recordings.
 */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  frames: number;
  duration: number;
}

export interface TileRequest {
  t0: number;
  t1: number;
  width: number;
  height: number;
  fmax: number;
  window: number;
  zeroPad: number;
  /** Channel within the file, from 0. */
  channel: number;
}

export interface Source {
  readonly kind: "desktop" | "demo";
  listDir(path: string): Promise<{ name: string; isDir: boolean }[]>;
  readText(path: string): Promise<string | null>;
  /** Writes a text file, making its folder if needed. Only review files are written. */
  writeText(path: string, contents: string): Promise<void>;
  /** The signed-in user's name, to sign notes and edits ("" when unknown). */
  userName(): Promise<string>;
  pickFolder(title: string): Promise<string | null>;
  wavInfo(path: string): Promise<WavInfo>;
  /** Tile bytes, height × width, top row first. 0 = DB_FLOOR, 255 = 0 dB. */
  spectrogram(path: string, req: TileRequest): Promise<Uint8Array>;
  /** One channel's samples from t0 to t1 seconds. */
  audio(path: string, channel: number, t0: number, t1: number): Promise<Float32Array<ArrayBuffer>>;
}

export function joinPath(...parts: string[]): string {
  return parts
    .filter((p) => p !== "")
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, "")))
    .join("/");
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** The folder that holds `path`, or null at a root (C:\\, /). */
export function parentPath(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const i = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (i <= 0) return null;
  const parent = trimmed.slice(0, i);
  return /^[A-Za-z]:$/.test(parent) ? parent + "\\" : parent;
}

export function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function createSource(): Promise<Source> {
  if (isDesktop()) {
    const { desktopSource } = await import("./desktopSource");
    return desktopSource;
  }
  const { demoSource } = await import("./demoSource");
  return demoSource;
}
