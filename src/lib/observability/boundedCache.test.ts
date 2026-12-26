import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createBoundedCache,
  estimateJsonBytes,
  listBoundedCacheStats,
  pruneAllBoundedCaches,
  unregisterBoundedCache,
} from "./boundedCache";

describe("createBoundedCache", () => {
  it("enforces LRU eviction and tracks hit/miss/eviction metrics", () => {
    let now = 1_000;
    const cache = createBoundedCache<string>({
      name: "test:lru",
      maxEntries: 2,
      ttlMs: 60_000,
      now: () => now,
      register: false,
    });

    cache.set("a", "1");
    cache.set("b", "2");
    assert.equal(cache.get("a"), "1"); // promotes a to MRU; b is now LRU
    cache.set("c", "3"); // evicts b

    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.get("a"), "1");
    assert.equal(cache.get("c"), "3");

    const stats = cache.stats();
    assert.equal(stats.size, 2);
    assert.equal(stats.hits, 3);
    assert.equal(stats.misses, 1);
    assert.equal(stats.evictions, 1);
    assert.equal(stats.hitRate, 0.75);
  });

  it("expires entries by TTL and prunes expired items before evicting live entries", () => {
    let now = 1_000;
    const cache = createBoundedCache<number>({
      name: "test:ttl",
      maxEntries: 2,
      ttlMs: 5_000,
      now: () => now,
      register: false,
    });

    cache.set("short", 1, 1_000);
    cache.set("long", 2, 10_000);
    now = 2_500; // "short" is expired, "long" is still valid

    cache.set("fresh", 3);
    assert.equal(cache.get("long"), 2);
    assert.equal(cache.get("fresh"), 3);
    assert.equal(cache.stats().expirations, 1);
    assert.equal(cache.stats().evictions, 0);
  });

  it("enforces maxBytes budget and skips oversized single payloads", () => {
    const cache = createBoundedCache<{ text: string }>({
      name: "test:bytes",
      maxEntries: 10,
      ttlMs: 60_000,
      maxBytes: 100,
      sizeOf: estimateJsonBytes,
      register: false,
    });

    assert.equal(cache.set("k1", { text: "a".repeat(30) }), true); // ~42 bytes
    assert.equal(cache.set("k2", { text: "b".repeat(30) }), true); // ~84 bytes total
    assert.equal(cache.set("k3", { text: "c".repeat(30) }), true); // evicts k1 -> ~84 bytes
    assert.equal(cache.get("k1"), undefined);
    assert.ok(cache.stats().totalBytes <= 100);

    // Oversized payload is rejected cleanly without clearing existing valid entries
    assert.equal(cache.set("huge", { text: "x".repeat(200) }), false);
    assert.equal(cache.stats().oversizedSkips, 1);
    assert.ok(cache.get("k3") !== undefined);
  });

  it("registers into global diagnostic registry and supports global pruning", () => {
    let now = 10_000;
    const name = "test:registry-prune";
    try {
      const cache = createBoundedCache<string>({
        name,
        maxEntries: 4,
        ttlMs: 1_000,
        now: () => now,
      });
      cache.set("a", "1");
      assert.ok(listBoundedCacheStats().some((item) => item.name === name && item.size === 1));
      now = 12_000;
      const pruned = pruneAllBoundedCaches();
      assert.ok(pruned.entriesPruned >= 1);
      assert.equal(cache.size, 0);
    } finally {
      unregisterBoundedCache(name);
    }
  });

  it("coalesces concurrent getOrCompute calls via single-flight and supports bypassCache", async () => {
    const cache = createBoundedCache<number>({
      name: "test:singleflight",
      maxEntries: 4,
      ttlMs: 60_000,
      register: false,
    });

    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return calls * 10;
    };

    const [a, b, c] = await Promise.all([
      cache.getOrCompute("k", loader),
      cache.getOrCompute("k", loader),
      cache.getOrCompute("k", loader),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual([a, b, c], [10, 10, 10]);

    // Subsequent call hits cache without invoking loader
    assert.equal(await cache.getOrCompute("k", loader), 10);
    assert.equal(calls, 1);

    // bypassCache refreshes value
    assert.equal(await cache.getOrCompute("k", loader, { bypassCache: true }), 20);
    assert.equal(calls, 2);
  });
});
