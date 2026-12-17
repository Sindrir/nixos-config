import test from "node:test";
import assert from "node:assert/strict";
import { parseCache, cacheState } from "./cache.js";

const MIN = 60_000;

test("reads the label, and nothing from a missing or broken one", () => {
  assert.deepEqual(parseCache("100,3600000,160000,warn"), { expiresAt: 100, ttl: 3600000, tokens: 160000, context: "warn" });
  for (const label of [undefined, "", "x,y"]) assert.equal(parseCache(label), null);
});

test("levels follow the time left", () => {
  const at = (left, ttl = 60 * MIN) => cacheState({ expiresAt: left, ttl }, 0);
  assert.deepEqual(at(40 * MIN), { level: "ok", text: "40 min" });
  assert.deepEqual(at(10 * MIN), { level: "warn", text: "10 min" });
  assert.deepEqual(at(3 * MIN), { level: "alarm", text: "3 min" });
  assert.deepEqual(at(0), { level: "expired", text: "expired" });
  assert.deepEqual(at(40_000, 5 * MIN), { level: "warn", text: "<1 min" });
});
