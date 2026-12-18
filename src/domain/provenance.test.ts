import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { ALGORITHM_COLUMNS, LABEL_SET_COLUMNS, buildProvenance, headerRow, labelSetsFor, lineage, parseCsv, reviewLevel, sameFile } from "./provenance";

test("parseCsv reads quoted cells, doubled quotes, line breaks in cells and a byte order mark", () => {
  const rows = parseCsv('\uFEFFa,b,c\r\n1,"two, three","say ""hi"""\n"line\none",,x\n\n');
  assert.deepEqual(rows, [
    ["a", "b", "c"],
    ["1", "two, three", 'say "hi"'],
    ["line\none", "", "x"]
  ]);
});

const ALGOS = `algorithm_id,name,version,parent_id,status,notes,lab_only
bg-1,Background detector,1.0,,retired,,x
bg-2,Background detector,2.0,bg-1,current,"tuned, retrained",
bg-3,Background detector,3.0,bg-9,experimental,,`;

const SETS = `label_set_id,run_id,algorithm_id,session,label_kind,label_file,generated_at,human_review,derived_from
a,r1,bg-1,M93A_s1,background,labels/a.txt,2026-11-01T10:00,full,
b,r1,bg-1,M93A_s2,background,labels/b.txt,2026-11-01T11:00,,
c,r2,bg-2,M93A_s1,background,S1_new_labels/new.txt,2026-12-01T09:00,partial,
d,,bg-2,M93A_s1,focal,,2026-12-02T09:00,none,c
e,r3,ghost,M93A_s1,background,,2026-12-03,,zz`;

test("buildProvenance links algorithms, runs and label sets, and reports what doesn't link", () => {
  const p = buildProvenance("prov", ALGOS, SETS);
  assert.equal(p.algorithms.length, 3);
  assert.equal(p.byId.get("bg-2")?.notes, "tuned, retrained");
  assert.deepEqual(p.byId.get("bg-1")?.extra, [["lab_only", "x"]]);
  assert.deepEqual(p.children.get("bg-1")?.map((a) => a.algorithm_id), ["bg-2"]);
  const runs = p.runs.get("bg-1")!;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].sets.length, 2);
  assert.deepEqual(runs[0].review, { none: 1, partial: 0, full: 1, other: 0 });
  assert.equal(runs[0].first, "2026-11-01T10:00");
  // A row with no run_id is a run of its own; newest run first.
  assert.deepEqual(p.runs.get("bg-2")!.map((r) => r.id), ["d", "r2"]);
  const text = p.problems.map((x) => x.text).join("\n");
  assert.match(text, /Missing columns: .*created_date/);
  assert.match(text, /bg-3 is built from bg-9/);
  assert.match(text, /algorithm ghost/);
  assert.match(text, /e is derived from zz/);
  assert.equal(lineage(p, "bg-2")[0].algorithm_id, "bg-1");
});

test("missing files are reported, not thrown", () => {
  const p = buildProvenance("prov", null, null);
  assert.equal(p.algorithms.length, 0);
  assert.equal(p.problems.length, 2);
});

test("labelSetsFor finds the rows for the open labels", () => {
  const p = buildProvenance("prov", ALGOS, SETS);
  const ids = (o: Parameters<typeof labelSetsFor>[1]) => labelSetsFor(p, o).map((l) => l.label_set_id);
  assert.deepEqual(ids({ catalogId: "M93A_s1", kind: "focal", folder: null, files: [] }), ["d"]);
  assert.deepEqual(ids({ catalogId: "M93A_s1", kind: "all", folder: null, files: [] }), ["a", "c", "d", "e"]);
  assert.deepEqual(ids({ catalogId: null, kind: null, folder: "D:\\rec\\S1_new_labels", files: ["D:\\rec\\S1_new_labels\\new.txt"] }), ["c"]);
});

test("sameFile matches whole path parts only", () => {
  assert.ok(sameFile("labels/a.txt", "D:/x/labels/a.txt"));
  assert.ok(!sameFile("a.txt", "D:/x/labels/ba.txt"));
  assert.ok(!sameFile("", "D:/x"));
});

test("reviewLevel reads the usual spellings", () => {
  assert.equal(reviewLevel(""), "none");
  assert.equal(reviewLevel("Partial"), "partial");
  assert.equal(reviewLevel("full"), "full");
  assert.equal(reviewLevel("at Hopkins"), "other");
});

test("the template sheets have exactly the documented columns", () => {
  const first = (f: string) => readFileSync(new URL(`../../provenance/${f}`, import.meta.url), "utf8").split(/\r?\n/)[0];
  assert.equal(first("algorithms.csv"), headerRow(ALGORITHM_COLUMNS));
  assert.equal(first("label_sets.csv"), headerRow(LABEL_SET_COLUMNS));
  const p = buildProvenance("provenance", readFileSync(new URL("../../provenance/algorithms.csv", import.meta.url), "utf8"), readFileSync(new URL("../../provenance/label_sets.csv", import.meta.url), "utf8"));
  assert.deepEqual(p.problems, []);
});
