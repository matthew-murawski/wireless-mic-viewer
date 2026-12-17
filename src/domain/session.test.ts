import assert from "node:assert/strict";
import { test } from "node:test";

import { combinedOrder, dateFromName, denoisedFolderName, findLabelSets, parseAudacityLabels, parseChannels, parsePredictions, rankLabelSets, sessionName } from "./session";
import { parseMicMapCsv, proximityOrder } from "./micmap";
import { parentPath } from "../storage/source";

test("channels come from wav names, ordered by track number", () => {
  const ch = parseChannels(["HomeCage_2026.07.13_S6_10-LK-11B.wav", "HomeCage_2026.07.13_S6_02-LK-8B.wav", "HomeCage_2026.07.13_S6_01-LK-8A.wav", "notes.txt"]);
  assert.deepEqual(ch.map((c) => [c.track, c.mic, c.index]), [[1, "LK-8A", 0], [2, "LK-8B", 1], [10, "LK-11B", 2]]);
  assert.equal(sessionName(["HomeCage_2026.07.13_S6_01-LK-8A.wav"], "D:/wav/2026.07.14_S6"), "HomeCage_2026.07.13_S6");
});

test("old folders that number every track 01 fall back to sorted order", () => {
  const ch = parseChannels(["S_01-LK-2A.wav", "S_01-LK-1A.wav"]);
  assert.deepEqual(ch.map((c) => [c.track, c.mic]), [[1, "LK-1A"], [2, "LK-2A"]]);
});

test("dates come from session names", () => {
  assert.equal(dateFromName("HomeCage_2026.07.13_S6"), "2026-07-13");
  assert.equal(dateFromName("2026_07_16"), "2026-07-16");
  assert.equal(dateFromName("nothing"), null);
});

test("label files are grouped into sets by tag and matched by track", () => {
  const sets = findLabelSets([
    "HomeCage_2026.07.13_S6_wireless_labels_eisafpot_ch18.txt",
    "HomeCage_2026.07.13_S6_wireless_labels_eisafpot_ch1.txt",
    "HomeCage_2026.07.13_S6_wireless_labels_nkozkm54_ch2.txt",
    "Other_2026.07.12_S1_wireless_labels_abc_ch1.txt",
    "readme.txt"
  ]);
  assert.equal(sets.length, 3);
  assert.equal(sets[0].tag, "eisafpot");
  assert.equal(sets[0].kind, "per-channel");
  assert.deepEqual(sets[0].files.map((f) => f.track).sort((a, b) => a - b), [1, 18]);
  const ranked = rankLabelSets(sets, "HomeCage_2026.07.13_S6");
  assert.equal(ranked.length, 3);
  assert.ok(ranked.slice(0, 2).every((s) => s.prefix.startsWith("HomeCage_2026.07.13_S6")));
});

test("audacity labels parse with optional spectral lines", () => {
  const labels = parseAudacityLabels("263.813120\t263.987200\tsd\n\\\t3000\t12000\n10\t9\tphee\r\nbad line\n", 18);
  assert.equal(labels.length, 2);
  assert.deepEqual([labels[0].onset, labels[0].offset, labels[0].text, labels[0].fmin, labels[0].fmax], [263.81312, 263.9872, "sd", 3000, 12000]);
  assert.deepEqual([labels[1].onset, labels[1].offset], [9, 10]);
});

const CSV = `date,room,mic,mic_type,target_type,cage_id,level,cube,door_id,door_side,x_in,y_in,z_in,group_type,monkeys
2026-07-13,4055,LK-1A,wireless,cube,cage_1,top,cage_1_top,,,15,90,45,pair,Abu; Humbug
2026-07-13,4055,LK-1B,wireless,cube,cage_3,top,cage_3_top,,,45,90,45,single,Mr. Darcy
2026-07-13,4055,LK-2A,wireless,cube,cage_3,bottom,cage_3_bottom,,,45,90,15,pair,Pringle; Tournier
2026-07-13,4055,LK-2B,wireless,cube,cage_4,top,cage_4_top,,,75,90,45,pair,"Ernie; Blanche"
2026-07-13,4055,LK-9A,wireless,cube,cage_9,top,cage_9_top,,,105,15,45,family,Ginny
2026-07-13,4055,PB-1,wired,free,,,,,,250,45,40,,`;

test("mic map csv gives positions and monkeys", () => {
  const places = parseMicMapCsv(CSV);
  assert.equal(places.size, 6);
  assert.deepEqual(places.get("LK-2B")!.monkeys, ["Ernie", "Blanche"]);
  assert.equal(places.get("LK-2A")!.z, 15);
});

test("proximity order puts the nearest mics directly around the focal one", () => {
  const places = parseMicMapCsv(CSV);
  const mics = ["LK-1A", "LK-1B", "LK-2A", "LK-2B", "LK-9A", "LK-99Z"];
  const order = proximityOrder(mics, "LK-2A", (m) => places.get(m));
  // From LK-2A: 1B 30 in, 1A 42 in, 2B 42 in (tie keeps input order), 9A 98 in. Nearest goes above,
  // next below, alternating outward; the mic with no position goes last.
  assert.deepEqual(order, ["LK-2B", "LK-1B", "LK-2A", "LK-1A", "LK-9A", "LK-99Z"]);
});

test("combined recordings: one label file with ch=N, and predictions.json", () => {
  const sets = findLabelSets(["001_WirelessTest_2026.12.16_S1_combined_audio_labels.txt", "predictions.json", "notes.txt"]);
  assert.deepEqual(sets.map((s) => s.kind), ["combined", "predictions"]);
  assert.equal(sets[0].tag, "WirelessTest_2026.12.16_S1_combined_audio");
  const l = parseAudacityLabels("2.933760\t3.230720\ttrill call=0.934 conf=0.975 ch=7 target_ref_db=+21.2dB dish_margin_db=+11.0dB\n", 0)[0];
  assert.equal(l.text, "trill");
  assert.equal(l.combinedChannel, 7);
  assert.equal(l.fields.dish_margin_db, "+11.0dB");
  const p = parsePredictions(JSON.stringify({ files: [{ detections: [{ call_type: "phee", channel: 13, start_time_s: 11.6, end_time_s: 11.7, call_type_score: 0.9031, dish_margin_db: 6.93 }] }] }));
  assert.deepEqual([p[0].text, p[0].combinedChannel, p[0].fields.call_type_score, p[0].fields.dish_margin_db], ["phee", 13, "0.903", "6.930"]);
});

test("combined channel order: plain text sort, reference mic last", () => {
  const mics = ["LK-1A", "LK-1B", "LK-2A", "LK-9B", "LK-10A", "LK-10B", "LK-11A", "LK-11B"];
  assert.deepEqual(combinedOrder(mics, "LK-11B"), ["LK-10A", "LK-10B", "LK-11A", "LK-1A", "LK-1B", "LK-2A", "LK-9B", "LK-11B"]);
});

test("plain LK-xx.wav names work too", () => {
  const ch = parseChannels(["LK-10A.wav", "LK-1A.wav", "LK-2B.wav"]);
  assert.deepEqual(ch.map((c) => c.mic), ["LK-1A", "LK-2B", "LK-10A"]);
});

test("every plain .txt in a label folder is a combined set; mic= and source details are kept", () => {
  const sets = findLabelSets(["new_types.txt", "new_types_and_lines.txt", "removed.txt", "README.txt", "x_det_ch01.txt"]);
  assert.deepEqual(sets.filter((s) => s.kind === "combined").map((s) => s.files[0].file).sort(), ["new_types.txt", "new_types_and_lines.txt", "removed.txt"]);
  const [l] = parseAudacityLabels("1.5\t1.9\tphee ch=7 mic=LK-2B was=trill source=uncertain cage=C3\n", 0);
  assert.equal(l.text, "phee");
  assert.equal(l.combinedChannel, 7);
  assert.deepEqual([l.fields.mic, l.fields.was, l.fields.source, l.fields.cage], ["LK-2B", "trill", "uncertain", "C3"]);
  const named = findLabelSets(["WirelessTest_2026.12.16_S1_labels.txt", "3_new_types_labels.txt", "2_new_types_trial_lines_labels.txt", "1_rejected_by_typer_labels.txt", "predictions.json"]);
  assert.equal(rankLabelSets(named, "WirelessTest_2026.12.16_S1").length, 5);
});

test("parent folders of Windows and posix paths", () => {
  assert.equal(parentPath("D:\\wav\\wireless\\S1_drift_corrected"), "D:\\wav\\wireless");
  assert.equal(parentPath("D:\\wav\\"), "D:\\");
  assert.equal(parentPath("/data/S1/"), "/data");
  assert.equal(parentPath("D:\\"), null);
});

test("denoised copies come from the folder beside the recording with the same first word", () => {
  const beside = ["S1", "S1_denoised", "S1_drift_corrected", "S10_denoised", "S2"];
  assert.equal(denoisedFolderName(beside, "S1_drift_corrected"), "S1_denoised");
  assert.equal(denoisedFolderName(beside, "S2"), null);
  assert.equal(denoisedFolderName(beside, "S1_denoised"), null);
});
