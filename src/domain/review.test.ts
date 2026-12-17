import assert from "node:assert/strict";
import { test } from "node:test";

import { addLabel, addNote, deleteLabel, deleteNote, emptyReview, labelHistory, labelProvenance, parseReview, record, redo, startTrack, summarize, toAudacity, trackKey, undo, updateLabel, updateNote, type History, type Review } from "./review";
import type { Label } from "./session";

const s = { author: "matt", at: "2026-12-17T12:00:00Z" };
const auto: Label[] = [
  { id: "a-0", track: 1, onset: 1, offset: 1.5, text: "phee", fields: { conf: "0.9", ch: "1" } },
  { id: "a-1", track: 2, onset: 3, offset: 3.2, text: "trill", fields: {} }
];

test("an edited track starts as a copy of the automatic labels and never changes them", () => {
  const r = startTrack(emptyReview("S1"), "set", "demo", auto, s);
  const t = r.tracks.set;
  assert.equal(t.labels.length, 2);
  assert.deepEqual(t.history.map((c) => c.action), ["start"]);
  const r2 = updateLabel(r, "set", "a-0", { text: "trill", offset: 1.7 }, s);
  assert.equal(auto[0].text, "phee");
  assert.equal(auto[0].offset, 1.5);
  assert.equal(r2.tracks.set.labels[0].text, "trill");
  assert.deepEqual(r2.tracks.set.history.map((c) => c.action), ["start", "retime", "retype"]);
  assert.equal(labelProvenance(r2.tracks.set.labels[0]), "Automatic label, type was phee, offset +200 ms");
  assert.equal(startTrack(r2, "set", "demo", [], s), r2);
});

test("adding, deleting and unchanged edits", () => {
  let r: Review = startTrack(emptyReview("S1"), "set", "demo", auto, s);
  const added = addLabel(r, "set", { track: 3, onset: 2.5, offset: 2, text: "tsik" }, s);
  r = added.review;
  const m = r.tracks.set.labels.find((l) => l.id === added.id)!;
  assert.deepEqual([m.onset, m.offset, m.from], [2, 2.5, null]);
  assert.equal(updateLabel(r, "set", "a-1", { text: "trill" }, s), r);
  r = deleteLabel(r, "set", "a-1", s);
  assert.deepEqual(summarize(r.tracks.set), { added: 1, deleted: 1, retimed: 0, retyped: 0 });
  assert.equal(labelHistory(r.tracks.set, "a-1")[0].before?.text, "trill");
});

test("undo and redo move through whole reviews", () => {
  let h: History<Review> = { past: [], present: emptyReview("S1"), future: [] };
  h = record(h, addNote(h.present, { kind: "session" }, "noisy day", s).review);
  h = record(h, updateNote(h.present, "n1", { text: "very noisy day" }, s));
  assert.equal(h.present.notes[0].text, "very noisy day");
  h = undo(h);
  assert.equal(h.present.notes[0].text, "noisy day");
  h = undo(h);
  assert.equal(h.present.notes.length, 0);
  h = redo(h);
  assert.equal(h.present.notes[0].text, "noisy day");
  h = record(h, deleteNote(h.present, "n1"));
  assert.equal(h.future.length, 0);
});

test("the edited track as an Audacity file names each label's mic", () => {
  let r = startTrack(emptyReview("S1"), "set", "demo", auto, s);
  r = updateLabel(r, "set", "a-1", { text: "twitter" }, s);
  const text = toAudacity(r.tracks.set, (t) => `LK-${t}A`);
  assert.equal(text, "1.000000\t1.500000\tphee conf=0.9 mic=LK-1A edit=kept\n3.000000\t3.200000\ttwitter mic=LK-2A edit=changed\n");
});

test("saved reviews read back, and anything else starts empty", () => {
  const r = addNote(emptyReview("S1"), { kind: "spot", track: 2, time: 4, y: 0.5 }, "hi", s).review;
  assert.deepEqual(parseReview(JSON.stringify(r), "S1"), r);
  assert.deepEqual(parseReview("not json", "S1"), emptyReview("S1"));
  assert.deepEqual(parseReview(null, "S1"), emptyReview("S1"));
  assert.equal(trackKey("D:/x/labels|pre|tag", "D:/x/labels"), "pre|tag");
});
