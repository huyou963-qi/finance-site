/**
 * 防止把 scrape.provider 分发重新堆回 fetchSubscriptionIncremental.ts。
 * 新 provider 必须写入 fetchIncrementalRegistry.ts。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const projectDir = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(resolve(projectDir, path), "utf8");

test("fetchSubscriptionIncremental stays thin: no scrape.provider if-ladder", () => {
  const src = read("src/lib/data/scheduler/fetchSubscriptionIncremental.ts");
  assert.match(src, /resolveRestFetchIncremental/);
  assert.match(src, /resolveBulkFetchIncremental/);
  assert.doesNotMatch(
    src,
    /scrapeObj\.provider\s*===/,
    "provider equality checks belong in fetchIncrementalRegistry.ts",
  );
  assert.doesNotMatch(
    src,
    /provider\.startsWith\(/,
    "provider prefix matches belong in fetchIncrementalRegistry.ts",
  );
});

test("fetchIncrementalRegistry exposes exact scrape provider maps", () => {
  const src = read("src/lib/data/scheduler/fetchIncrementalRegistry.ts");
  assert.match(src, /export const REST_SCRAPE_PROVIDER_HANDLERS/);
  assert.match(src, /export const BULK_SCRAPE_PROVIDER_HANDLERS/);
  assert.match(src, /export function resolveRestFetchIncremental/);
  assert.match(src, /export function resolveBulkFetchIncremental/);
});
