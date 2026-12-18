/**
 * A made-up session for working on the interface in a browser: 20 mics, ten minutes, synthetic
 * marmoset-like calls heard loudest on the nearest mic, detector labels and a mic map.
 */
import { DEMO_MICS } from "./demoMics";
import type { Source, TileRequest } from "./source";

const ROOT = "demo/S1_session";
const LABELS = "demo/S1_session/labels";
/** A second run's labels, in a folder beside the recording, as the refined S1 labels are. */
const NEW_LABELS = "demo/S1_new_labels";
/** Denoised copies, in a folder beside the recording. */
const DENOISED = "demo/S1_denoised";
const MICMAP = "demo-micmap";
/** Made-up provenance sheets, so the Algorithms page has something to show. */
const PROVENANCE = "demo/provenance";
const DATE = "2026-06-17";
const PREFIX = "Demo_2026.06.17_S1";
const SR = 96000;
const DURATION = 600;

type Kind = "phee" | "trill" | "twitter" | "tsik" | "sd" | "noise" | "trillphee";
interface Ev { k: Kind; t: number; d: number; src: number; f: number }

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function amp(ch: number, src: number) {
  const a = DEMO_MICS[ch], b = DEMO_MICS[src];
  const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / 42;
  return Math.exp(-d * d);
}

const EVENTS: Ev[] = (() => {
  const r = rng(11), out: Ev[] = [];
  const kinds: Kind[] = ["phee", "phee", "trill", "trill", "twitter", "tsik", "sd", "noise", "noise", "trillphee", "phee", "trill"];
  let t = 0.5;
  while (t < DURATION - 2) {
    const k = kinds[Math.floor(r() * kinds.length)], src = Math.floor(r() * DEMO_MICS.length);
    const d = k === "phee" ? 0.9 + r() * 0.8 : k === "trillphee" ? 0.8 + r() * 0.5 : k === "trill" ? 0.3 + r() * 0.3 : k === "twitter" ? 0.6 + r() * 0.4 : k === "tsik" ? 0.08 : k === "sd" ? 0.12 : 0.05 + r() * 0.12;
    out.push({ k, t, d, src, f: 6200 + r() * 1800 });
    t += d + 0.25 + r() * 1.6;
  }
  return out;
})();

function wavName(i: number) {
  return `${PREFIX}_${String(i + 1).padStart(2, "0")}-${DEMO_MICS[i].name}.wav`;
}

function labelText(track: number): string {
  const ch = track - 1, r = rng(track * 7);
  const rows: string[] = [];
  for (const e of EVENTS) {
    const heard = e.k !== "noise" && (e.src === ch || (amp(ch, e.src) > 0.55 && r() < 0.3));
    const falsePositive = e.k === "noise" && e.src === ch && r() < 0.2;
    if (heard || falsePositive) rows.push(`${e.t.toFixed(6)}\t${(e.t + e.d).toFixed(6)}\t${falsePositive ? "unknown" : e.k}`);
  }
  return rows.join("\n") + "\n";
}

/** One combined file for the second run: each call once, on its source mic, by name (mic=). */
function newTypesText(): string {
  const r = rng(99);
  return EVENTS.filter((e) => e.k !== "noise")
    .map((e) => {
      const uncertain = r() < 0.2;
      const mic = DEMO_MICS[uncertain ? (e.src + 1) % DEMO_MICS.length : e.src];
      const was = r() < 0.25 ? "trill" : e.k;
      return `${(e.t - 0.02).toFixed(6)}\t${(e.t + e.d + 0.03).toFixed(6)}\t${e.k} mic=${mic.name} was=${was} source=${uncertain ? "uncertain" : "confident"} cage=${mic.cage.replace("Cage ", "C")} margin_db=${(3 + 9 * r()).toFixed(1)}`;
    })
    .join("\n") + "\n";
}

function micMapCsv(): string {
  const head = "date,room,mic,mic_type,target_type,cage_id,level,cube,door_id,door_side,x_in,y_in,z_in,group_type,monkeys";
  return [head, ...DEMO_MICS.map((m) => `${DATE},4055,${m.name},wireless,cube,${m.cage.replace("Cage ", "cage_")},${m.level},,,,${m.x},${m.y},${m.z},,"${m.monkeys.replace(/, /g, "; ")}"`)].join("\n");
}

function trackOf(path: string) {
  const m = /_(\d+)-LK/.exec(path);
  return m ? Number(m[1]) - 1 : 0;
}

/** Synthetic spectrogram in tile bytes (0 = -160 dB, 255 = 0 dB). */
function tile(ch: number, req: TileRequest, quiet: boolean): Uint8Array {
  const { width: W, height: H } = req;
  const fmax = Math.min(req.fmax, SR / 2);
  const out = new Uint8Array(W * H);
  const r = rng(ch * 977 + Math.round(req.t0 * 10));
  const col = new Float32Array(H);
  const minBw = (1.2 * fmax) / H;
  const span = req.t1 - req.t0;
  const lo = EVENTS.findIndex((e) => e.t + e.d >= req.t0);
  for (let x = 0; x < W; x++) {
    const t = req.t0 + (span * (x + 0.5)) / W;
    const rumble = 0.1 + 0.05 * Math.sin(t * 0.9 + ch * 1.7);
    for (let y = 0; y < H; y++) {
      const f = fmax * (1 - (y + 0.5) / H), n = r();
      col[y] = rumble * n * n * n * n * n * 2.4 + 0.3 * Math.exp(-f / 700) * (0.4 + n);
    }
    for (let i = Math.max(0, lo); i < EVENTS.length && EVENTS[i].t <= t; i++) {
      const e = EVENTS[i];
      if (t > e.t + e.d) continue;
      const u = (t - e.t) / e.d, lt = t - e.t;
      let a = e.k === "noise" ? 0.5 : amp(ch, e.src) * 0.95;
      if (a < 0.04) continue;
      a *= Math.min(1, u * 10, (1 - u) * 10);
      if (e.k === "noise") {
        if (quiet) a *= 0.1;
        for (let y = 0; y < H; y++) col[y] += a * (0.25 + 0.6 * r()) * (0.35 + 0.65 * Math.exp(-(fmax * (1 - (y + 0.5) / H)) / 7000));
        continue;
      }
      let fc: number, bw = 160;
      if (e.k === "phee") fc = e.f + 700 * u;
      else if (e.k === "trillphee") fc = e.f + 500 * u + (u < 0.55 ? 380 : 90) * Math.sin(6.283 * 26 * lt);
      else if (e.k === "trill") fc = e.f + 450 * Math.sin(6.283 * 28 * lt);
      else if (e.k === "twitter") {
        const s = (lt % 0.11) / 0.11;
        if (s > 0.45) continue;
        fc = 5200 + (6500 * s) / 0.45;
        bw = 320;
      } else if (e.k === "tsik") { fc = 16000 - 9000 * u; bw = 900; }
      else { fc = e.f + 2600 - 900 * u; bw = 220; }
      const b = Math.max(bw, minBw);
      for (let y = 0; y < H; y++) {
        const f = fmax * (1 - (y + 0.5) / H), d1 = (f - fc) / b, d2 = (f - 2 * fc) / (b * 1.5);
        col[y] += a * (Math.exp(-d1 * d1) + 0.4 * Math.exp(-d2 * d2) + 0.07 * Math.exp(-f / 5000) * r());
      }
    }
    for (let y = 0; y < H; y++) {
      const v = Math.min(1, col[y] * 1.35);
      const db = -98 + 60 * Math.pow(v, 0.9);
      out[y * W + x] = Math.round(((db + 160) / 160) * 255);
    }
  }
  return out;
}

/** Files the demo "writes" (reviews), kept in the browser so they survive a reload. */
const WRITTEN = "wmv.demoFiles";
function written(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(WRITTEN) ?? "{}");
  } catch {
    return {};
  }
}

const DEMO_ALGORITHMS = `algorithm_id,name,version,parent_id,status,created_date,author,code_ref,model_file,model_checksum,description,method_summary,training_data,key_settings,changes_from_parent,eval_summary,notes
hopkins-legacy,Hopkins legacy labeler,unknown,,legacy,unknown,Hopkins lab,unknown,unknown,unknown,The labeling algorithm used at Hopkins for focal labels,unknown,unknown,unknown,,unknown,"Human-checked at Hopkins, not checked at Pitt."
demo-detector-v1,Demo call detector,1.0,,retired,2026-05-02,demo,a1b2c3d,models/demo_v1.pt,sha256:0f3a…,Made-up detector for the demo session,Spectrogram CNN on 0.5 s windows,Made-up sessions A–C (about 3000 calls),threshold=0.6; band 5–12 kHz,,precision 0.78 / recall 0.70 on made-up session D,"Demo data, not a real algorithm."
demo-detector-v2,Demo call detector,2.0,demo-detector-v1,current,2026-06-20,demo,e4f5a6b,models/demo_v2.pt,sha256:9c1d…,"Second version, which names each call's source mic",Same CNN plus a loudness comparison across mics to pick the source mic,Version 1's data plus made-up sessions E–F,threshold=0.55; band 5–14 kHz; min length 50 ms,"Retrained with more data; adds mic= and source= to each label",precision 0.84 / recall 0.77 on made-up session D,"Demo data, not a real algorithm."
`;

const DEMO_LABEL_SETS = `label_set_id,run_id,algorithm_id,subject,session,label_kind,source_audio,label_file,generated_at,generated_by,run_settings,human_review,reviewed_by,review_date,derived_from,notes
demo-v1-S1,demo-run-2026-06-17,demo-detector-v1,Demo,S1,background,demo/S1_session,demo/S1_session/labels,2026-06-17T14:05:00,demo,threshold=0.6,partial,demo,2026-06-18,,
demo-v1-S2,demo-run-2026-06-17,demo-detector-v1,Demo,S2,background,demo/S2_session,demo/S2_session/labels,2026-06-17T14:21:00,demo,threshold=0.6,none,,,,
demo-v1-S3,demo-run-2026-06-17,demo-detector-v1,Demo,S3,background,demo/S3_session,demo/S3_session/labels,2026-06-17T14:40:00,demo,threshold=0.6,none,,,,
demo-v2-S1,demo-run-2026-06-21,demo-detector-v2,Demo,S1,background,demo/S1_session,demo/S1_new_labels/new_types.txt,2026-06-21T09:12:00,demo,threshold=0.55,none,,,,
demo-v2-S2,demo-run-2026-06-21,demo-detector-v2,Demo,S2,background,demo/S2_session,demo/S2_new_labels/new_types.txt,2026-06-21T09:30:00,demo,threshold=0.55,full,demo,2026-06-22,,
`;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const demoSource: Source = {
  kind: "demo",
  async listDir(path) {
    if (path === ROOT) return [...DEMO_MICS.map((_, i) => ({ name: wavName(i), isDir: false })), { name: "labels", isDir: true }];
    if (path === DENOISED) return DEMO_MICS.map((_, i) => ({ name: wavName(i), isDir: false }));
    if (path === "demo") return [{ name: "S1_denoised", isDir: true }, { name: "S1_session", isDir: true }, { name: "S1_new_labels", isDir: true }];
    if (path === NEW_LABELS) return [{ name: "new_types.txt", isDir: false }];
    if (path === LABELS) return DEMO_MICS.map((_, i) => ({ name: `${PREFIX}_wireless_labels_demo_ch${String(i + 1).padStart(2, "0")}.txt`, isDir: false }));
    if (path === MICMAP) return [{ name: "4055", isDir: true }];
    if (path === `${MICMAP}/4055`) return [{ name: DATE, isDir: true }];
    if (path === `${MICMAP}/4055/${DATE}`) return [{ name: "mic_map.csv", isDir: false }];
    return [];
  },
  async readText(path) {
    const saved = written()[path];
    if (saved !== undefined) return saved;
    const m = /_ch(\d+)\.txt$/.exec(path);
    if (m) return labelText(Number(m[1]));
    if (path.endsWith("mic_map.csv")) return micMapCsv();
    if (path === `${NEW_LABELS}/new_types.txt`) return newTypesText();
    if (path === `${PROVENANCE}/algorithms.csv`) return DEMO_ALGORITHMS;
    if (path === `${PROVENANCE}/label_sets.csv`) return DEMO_LABEL_SETS;
    return null;
  },
  async writeText(path, contents) {
    localStorage.setItem(WRITTEN, JSON.stringify({ ...written(), [path]: contents }));
  },
  async userName() {
    return "demo";
  },
  async pickFolder(title) {
    return /mic map/i.test(title) ? MICMAP : /provenance/i.test(title) ? PROVENANCE : ROOT;
  },
  async wavInfo() {
    return { sampleRate: SR, channels: 1, bitsPerSample: 16, frames: SR * DURATION, duration: DURATION };
  },
  async spectrogram(path, req) {
    await delay(5);
    return tile(trackOf(path), req, path.startsWith(DENOISED));
  },
  async audio(_path, _channel, t0, t1) {
    const n = Math.max(0, Math.round((t1 - t0) * SR));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = 0.1 * Math.sin((2 * Math.PI * 7000 * i) / SR) * Math.min(1, i / 2000, (n - i) / 2000);
    return out;
  }
};
