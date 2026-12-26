import test from "node:test";
import assert from "node:assert/strict";
import { selectSubjectCandidate, smoothSubjectTrack } from "../subject-tracking.js";

test("initial subject selection prefers the largest detected face", () => {
  const small = { x: 0.2, y: 0.5, area: 0.01 };
  const large = { x: 0.8, y: 0.5, area: 0.09 };
  assert.equal(selectSubjectCandidate([small, large], null), large);
});

test("subject selection prefers continuity over a larger distant face", () => {
  const nearby = { x: 0.53, y: 0.48, area: 0.025 };
  const distant = { x: 0.92, y: 0.5, area: 0.09 };
  assert.equal(selectSubjectCandidate([distant, nearby], { x: 0.5, y: 0.5 }), nearby);
});

test("subject selection falls back to the largest face after a subject disappears", () => {
  const candidates = [
    { x: 0.1, y: 0.1, area: 0.01 },
    { x: 0.9, y: 0.9, area: 0.16 }
  ];
  assert.equal(selectSubjectCandidate(candidates, { x: 0.5, y: 0.5 }), candidates[1]);
});

test("smoothing returns a new track and reduces abrupt position changes", () => {
  const original = [{ time: 0, x: 0.2, y: 0.2 }, { time: 1, x: 0.8, y: 0.8 }];
  const result = smoothSubjectTrack(original);
  assert.notEqual(result, original);
  assert.deepEqual(original[1], { time: 1, x: 0.8, y: 0.8 });
  assert.ok(result[1].x < 0.8 && result[1].x > 0.2);
  assert.ok(result[1].y < 0.8 && result[1].y > 0.2);
});
