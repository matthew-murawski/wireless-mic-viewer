import assert from "node:assert/strict";
import { test } from "node:test";

import { audioPaths, buildCatalog, formatDay, formatDuration, monthGrid, shiftMonth, type CatalogIndex, type CatalogSession } from "./catalog";

const session = (id: string, n: number, date: string): CatalogSession => ({
  id, dataset: "a", animals: ["M1"], session: n, date, start: null, start_source: null, duration_s: 600, channels: 1, sample_rate: 50000,
  channel_map: "m", audio_file: `${id}.wav`, on_pc: true, on_server: true, notes: [], labels: []
});
const index: CatalogIndex = {
  categories: [{ id: "parabolic", label: "Parabolic", color: "#111111" }],
  datasets: [{ id: "a", category: "parabolic", label: "A", sessions: "a.json", audio_roots: { M1: ["D:/wav/M1/", "Z:/M1"], "*": ["X:/all"] } }],
  channel_maps: { m: ["M1"] }
};

test("months start on Sunday and cover every day once", () => {
  const weeks = monthGrid("2017-05");
  assert.equal(weeks[0][0].date, "2017-04-30");
  assert.equal(weeks.flat().filter((c) => c.inMonth).length, 31);
  assert.ok(weeks.every((w) => w.length === 7));
  assert.equal(monthGrid("2015-02").length, 4); // 28 days from a Sunday
  assert.equal(monthGrid("2016-02").flat().filter((c) => c.inMonth).length, 29);
});

test("months shift across years", () => {
  assert.equal(shiftMonth("2016-01", -1), "2015-12");
  assert.equal(shiftMonth("2015-12", 1), "2016-01");
});

test("days and durations read plainly", () => {
  assert.equal(formatDay("2017-05-03"), "Wed, 3 May 2017");
  assert.equal(formatDuration(36), "36 s");
  assert.equal(formatDuration(13320), "3 h 42 min");
  assert.equal(formatDuration(3599), "1 h 0 min");
});

test("days hold their sessions in order, with notes from uncatalogued sessions apart", () => {
  const note = (n: number, inCat: boolean) => ({ session: n, text: `note ${n}`, kind: "session" as const, in_catalog: inCat });
  const c = buildCatalog("D:/cat", index, new Map([["a", {
    days: [
      { date: "2017-05-04", animal: "M1", sessions: ["missing"], events: [], notes: [] },
      { date: "2017-05-03", animal: "M1", sessions: ["s2", "s1"], events: [], notes: [note(1, true), note(9, false)] }
    ],
    sessions: [session("s1", 1, "2017-05-03"), session("s2", 2, "2017-05-03")]
  }]]));
  assert.equal(c.days.length, 1);
  assert.deepEqual(c.days[0].sessions.map((s) => s.session), [1, 2]);
  assert.deepEqual(c.days[0].otherNotes.map((n) => n.session), [9]);
  assert.equal(c.days[0].duration, 1200);
  assert.equal(c.days[0].color, "#111111");
});

test("audio is looked for under the monkey's own folders, in order", () => {
  assert.deepEqual(audioPaths(index.datasets[0], session("s1", 1, "2017-05-03")), ["D:/wav/M1/s1.wav", "Z:/M1/s1.wav"]);
  assert.deepEqual(audioPaths(index.datasets[0], { ...session("s1", 1, "2017-05-03"), animals: ["M2"] }), ["X:/all/s1.wav"]);
});
