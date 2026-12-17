/**
 * The recording catalog: one file naming the datasets, and one file per dataset with its days and
 * sessions. The calendar and the list are both built from it. The viewer only reads it.
 */

export interface CatalogNote {
  text: string;
  /** "sorting" notes are about spike sorting, not the recording; the views fold them away. */
  kind: "session" | "sorting";
  source?: string;
}

export interface CatalogLabels {
  layer: "focal" | "background";
  animal: string | null;
  /** Channel of the audio file, from 1. */
  channel: number;
  /** Audacity label file, relative to the catalog folder. */
  file: string;
  calls: number;
  checked: boolean;
  reviewed_in_part?: boolean;
  warning?: string;
}

export interface CatalogSession {
  id: string;
  dataset: string;
  animals: string[];
  session: number;
  /** YYYY-MM-DD */
  date: string;
  start: string | null;
  /** "header" when the recorder wrote it; anything else is an estimate. */
  start_source: string | null;
  duration_s: number;
  channels: number;
  sample_rate: number;
  setup?: string;
  room?: string;
  channel_map: string;
  audio_file: string;
  on_pc: boolean;
  on_server: boolean;
  notes: CatalogNote[];
  labels: CatalogLabels[];
}

export interface CatalogDay {
  date: string;
  animal: string | null;
  sessions: string[];
  events: { from_session: number; text: string; source?: string }[];
  notes: (CatalogNote & { session: number; in_catalog: boolean })[];
}

export interface CatalogCategory {
  id: string;
  label: string;
  color: string;
}

export interface CatalogDataset {
  id: string;
  category: string;
  label: string;
  color?: string;
  /** Sessions file, relative to the catalog folder. */
  sessions: string;
  /** Folders to look for the audio in, best first, by monkey ("*" for all). */
  audio_roots: Record<string, string[]>;
}

export interface CatalogIndex {
  categories: CatalogCategory[];
  datasets: CatalogDataset[];
  channel_maps: Record<string, string[]>;
}

/** One dataset's recordings on one day: what a calendar cell, a list row and the day panel show. */
export interface DayEntry {
  key: string;
  date: string;
  dataset: CatalogDataset;
  color: string;
  animals: string[];
  sessions: CatalogSession[];
  events: CatalogDay["events"];
  /** Notes written that day about sessions that are not in the catalog. */
  otherNotes: CatalogDay["notes"];
  duration: number;
}

export interface Catalog extends CatalogIndex {
  folder: string;
  days: DayEntry[];
  byId: Map<string, CatalogSession>;
}

export function buildCatalog(folder: string, index: CatalogIndex, files: Map<string, { days: CatalogDay[]; sessions: CatalogSession[] }>): Catalog {
  const byId = new Map<string, CatalogSession>();
  const days: DayEntry[] = [];
  for (const dataset of index.datasets) {
    const file = files.get(dataset.id);
    if (!file) continue;
    for (const s of file.sessions) byId.set(s.id, s);
    const color = dataset.color ?? index.categories.find((c) => c.id === dataset.category)?.color ?? "#71717a";
    for (const d of file.days) {
      const sessions = d.sessions.map((id) => byId.get(id)).filter((s): s is CatalogSession => !!s).sort((a, b) => a.session - b.session);
      if (!sessions.length) continue;
      days.push({
        key: `${dataset.id}|${d.animal ?? ""}|${d.date}`,
        date: d.date,
        dataset,
        color,
        animals: [...new Set(sessions.flatMap((s) => s.animals))],
        sessions,
        events: d.events,
        otherNotes: d.notes.filter((n) => !n.in_catalog),
        duration: sessions.reduce((sum, s) => sum + s.duration_s, 0)
      });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  return { ...index, folder, days, byId };
}

/** Full paths to try for a session's audio, best first. */
export function audioPaths(dataset: CatalogDataset, s: CatalogSession): string[] {
  const roots = dataset.audio_roots[s.animals[0]] ?? dataset.audio_roots["*"] ?? [];
  return roots.map((r) => `${r.replace(/[\\/]+$/, "")}/${s.audio_file}`);
}

export interface MonthCell {
  date: string;
  day: number;
  inMonth: boolean;
}

/** The weeks of a month ("2017-05"), Sunday first, padded with the neighbouring months' days. */
export function monthGrid(month: string): MonthCell[][] {
  const [y, m] = month.split("-").map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: Math.ceil((lead + count) / 7) }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const at = new Date(Date.UTC(y, m - 1, 1 - lead + w * 7 + d));
      return { date: at.toISOString().slice(0, 10), day: at.getUTCDate(), inMonth: at.getUTCMonth() === m - 1 };
    })
  );
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

const utc = (date: string) => new Date(`${date}T00:00:00Z`);

/** "Wed, 3 May 2017" */
export function formatDay(date: string): string {
  const d = utc(date);
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return `${part({ weekday: "short" })}, ${d.getUTCDate()} ${part({ month: "short" })} ${d.getUTCFullYear()}`;
}

/** "May 2017" */
export function formatMonth(month: string): string {
  return utc(`${month}-01`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "3 h 42 min", "31 min" or "36 s" */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

export function countCalls(s: CatalogSession, layer: CatalogLabels["layer"]): number {
  return s.labels.filter((l) => l.layer === layer).reduce((n, l) => n + l.calls, 0);
}

export function plural(n: number, word: string): string {
  return `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
}
