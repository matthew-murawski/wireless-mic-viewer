/**
 * Reads the mic map app's daily spreadsheet, `<data folder>/<room>/<date>/mic_map.csv`, to learn
 * where each mic sits and who lives in its cage. The viewer only ever reads it.
 *
 * Columns (mic map v2): date, room, mic, mic_type, target_type, cage_id, level, cube, door_id,
 * door_side, x_in, y_in, z_in, group_type, monkeys. Older room-data exports have the same columns
 * with mic_config_name in place of date and room; both read the same way.
 */

export interface MicPlace {
  mic: string;
  cage: string;
  level: string;
  door: string;
  x: number;
  y: number;
  z: number;
  monkeys: string[];
}

/** Splits one CSV line, honouring double quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

export function parseMicMapCsv(text: string): Map<string, MicPlace> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const places = new Map<string, MicPlace>();
  if (!lines.length) return places;
  const head = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name);
  const iMic = col("mic");
  if (iMic < 0) return places;
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const get = (name: string) => (col(name) >= 0 ? (cells[col(name)] ?? "").trim() : "");
    const mic = (cells[iMic] ?? "").trim().toUpperCase();
    const x = Number(get("x_in"));
    const y = Number(get("y_in"));
    const z = Number(get("z_in"));
    if (!mic || get("x_in") === "" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    places.set(mic, {
      mic,
      cage: get("cage_id"),
      level: get("level"),
      door: get("door_id") ? `${get("door_id")} ${get("door_side")}`.trim() : "",
      x,
      y,
      z: Number.isFinite(z) ? z : 0,
      monkeys: get("monkeys").split(/;\s*/).filter(Boolean)
    });
  }
  return places;
}

export function distance(a: MicPlace, b: MicPlace): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Where a mic sits, in words: "Cage 3 bottom", "Door d1 inside". */
export function describePlace(p: MicPlace): string {
  if (p.cage) return `${p.cage.replace(/^cage_/i, "Cage ")} ${p.level}`.trim();
  if (p.door) return `Door ${p.door}`;
  return "";
}

/**
 * Orders mics around a focal one: the focal mic in the middle, its nearest neighbour directly above,
 * the next nearest directly below, and so on outward. Mics with no position go to the end, in their
 * original order. Ties keep the original order, so the result is stable.
 */
export function proximityOrder<T>(items: T[], focal: T, placeOf: (item: T) => MicPlace | undefined): T[] {
  const fp = placeOf(focal);
  if (!fp) return items.slice();
  const placed = items
    .map((item, i) => ({ item, i, p: placeOf(item) }))
    .filter((e) => e.item !== focal && e.p)
    .sort((a, b) => distance(fp, a.p!) - distance(fp, b.p!) || a.i - b.i);
  const unplaced = items.filter((item) => item !== focal && !placeOf(item));
  const around: T[] = [focal];
  placed.forEach((e, k) => {
    if (k % 2 === 0) around.unshift(e.item);
    else around.push(e.item);
  });
  return [...around, ...unplaced];
}
