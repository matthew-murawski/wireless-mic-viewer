import assert from "node:assert/strict";
import { test } from "node:test";

import { formatTime, heightBucket, labelColour, labelLanes, secondsPerPixel, visibleTiles, zoomFor } from "./view";

test("zoom levels step by root two and round trip", () => {
  assert.ok(Math.abs(secondsPerPixel(2) / secondsPerPixel(0) - 2) < 1e-9);
  const z = zoomFor(30, 1300);
  assert.ok(Math.abs(secondsPerPixel(z) * 1300 - 30) < 30 * 0.25);
});

test("visible tiles cover the view and stop at the end of the recording", () => {
  const z = 10;
  const span = 512 * secondsPerPixel(z);
  const tiles = visibleTiles(span * 1.5, 1024, z, 1e9);
  assert.deepEqual(tiles.map((t) => t.index), [1, 2, 3]);
  assert.deepEqual(visibleTiles(0, 1024, z, span * 0.5).map((t) => t.index), [0]);
});

test("height buckets are powers of two", () => {
  assert.equal(heightBucket(10), 32);
  assert.equal(heightBucket(33), 64);
  assert.equal(heightBucket(5000), 1024);
});

test("times and colours format", () => {
  assert.equal(formatTime(254.097, 3), "4:14.097");
  assert.equal(formatTime(5), "0:05.0");
  assert.equal(formatTime(3725, 0), "1:02:05");
  assert.equal(labelColour("Phee"), "#e2b44c");
  assert.equal(labelColour("sd"), "#86c26b");
  assert.equal(labelColour("whatever"), "#dfe3e8");
});

test("overlapping labels on a channel get their own lanes; the rest keep the whole row", () => {
  const lanes = labelLanes([
    { id: "a", onset: 0, offset: 2 },
    { id: "b", onset: 1, offset: 3 },
    { id: "c", onset: 2, offset: 4 },
    { id: "d", onset: 2.5, offset: 2.8 },
    { id: "e", onset: 5, offset: 6 }
  ]);
  assert.deepEqual(["a", "b", "c", "d", "e"].map((id) => lanes.get(id)), [
    { lane: 0, of: 3 },
    { lane: 1, of: 3 },
    { lane: 0, of: 3 },
    { lane: 2, of: 3 },
    { lane: 0, of: 1 }
  ]);
});
