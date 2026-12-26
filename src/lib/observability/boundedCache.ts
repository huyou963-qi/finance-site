/**
 * 进程内统一有界 LRU + TTL 缓存原语（可选字节预算 + 全局诊断注册表）。
 *
 * 目标：
 * 1. 强制每处进程内缓存具备确定性的条目上限（maxEntries）和过期时间（ttlMs），
 *    可选叠加总字节上限（maxBytes + sizeOf），避免高基数参数导致 OOM；
 * 2. 自动向进程级注册表汇报命中率、条目数、淘汰数和估算字节数，供管理端诊断接口观测；
 * 3. 保留简洁接口，未来如需切换到 Redis 等外部缓存只需在同一边界替换实现。
 */

export type BoundedCacheOptions<V> = {
  /** 诊断唯一名称，建议按域命名如 `forecast:us-cpi:run` */
  name: string;
  /** 最大缓存条目数（必须 >= 1） */
  maxEntries: number;
  /** 默认 TTL（毫秒，必须 >= 1） */
  ttlMs: number;
  /** 可选：总内存预算（字节，必须 >= 1） */
  maxBytes?: number;
  /** 可选：单条值字节估算函数（配合 maxBytes 使用） */
  sizeOf?: (value: V) => number;
  /** 可选：可注入时钟（单测用） */
  now?: () => number;
  /** 是否注册到全局诊断表（默认 true） */
  register?: boolean;
};

export type BoundedCacheStats = {
  name: string;
  size: number;
  maxEntries: number;
  totalBytes: number;
  maxBytes: number | null;
  ttlMs: number;
  hits: number;
  misses: number;
  hitRate: number | null;
  sets: number;
  evictions: number;
  expirations: number;
  oversizedSkips: number;
};

export interface BoundedCache<V> {
  readonly name: string;
  readonly size: number;
  get(key: string): V | undefined;
  set(key: string, value: V, ttlMs?: number): boolean;
  getOrCompute(
    key: string,
    loader: () => Promise<V>,
    options?: { ttlMs?: number; bypassCache?: boolean },
  ): Promise<V>;
  has(key: string): boolean;
  delete(key: string): boolean;
  clear(): void;
  prune(atNow?: number): number;
  stats(): BoundedCacheStats;
}

type CacheEntry<V> = {
  value: V;
  expiresAt: number;
  bytes: number;
};

type RegisteredCacheHandle = {
  stats: () => BoundedCacheStats;
  prune: () => number;
  clear: () => void;
};

const REGISTRY_KEY = Symbol.for("finance-site.bounded-cache-registry");

function getRegistry(): Map<string, RegisteredCacheHandle> {
  const g = globalThis as Record<symbol, Map<string, RegisteredCacheHandle> | undefined>;
  if (!g[REGISTRY_KEY]) {
    g[REGISTRY_KEY] = new Map<string, RegisteredCacheHandle>();
  }
  return g[REGISTRY_KEY]!;
}

export function createBoundedCache<V>(options: BoundedCacheOptions<V>): BoundedCache<V> {
  const name = options.name.trim();
  if (!name) throw new Error("BoundedCache name is required");
  if (!Number.isInteger(options.maxEntries) || options.maxEntries < 1) {
    throw new Error(`BoundedCache(${name}) maxEntries must be an integer >= 1`);
  }
  if (!Number.isFinite(options.ttlMs) || options.ttlMs < 1) {
    throw new Error(`BoundedCache(${name}) ttlMs must be >= 1`);
  }
  if (
    options.maxBytes !== undefined &&
    (!Number.isFinite(options.maxBytes) || options.maxBytes < 1)
  ) {
    throw new Error(`BoundedCache(${name}) maxBytes must be >= 1`);
  }

  const maxEntries = options.maxEntries;
  const defaultTtlMs = Math.floor(options.ttlMs);
  const maxBytes = options.maxBytes !== undefined ? Math.floor(options.maxBytes) : undefined;
  const sizeOf = options.sizeOf;
  const now = options.now ?? Date.now;

  const entries = new Map<string, CacheEntry<V>>();
  const inFlight = new Map<string, Promise<V>>();
  let totalBytes = 0;
  let hits = 0;
  let misses = 0;
  let sets = 0;
  let evictions = 0;
  let expirations = 0;
  let oversizedSkips = 0;

  function removeEntry(key: string): boolean {
    const existing = entries.get(key);
    if (!existing) return false;
    entries.delete(key);
    totalBytes = Math.max(0, totalBytes - existing.bytes);
    return true;
  }

  function pruneAt(timestamp: number): number {
    let removed = 0;
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= timestamp) {
        entries.delete(key);
        totalBytes = Math.max(0, totalBytes - entry.bytes);
        expirations += 1;
        removed += 1;
      }
    }
    return removed;
  }

  const cache: BoundedCache<V> = {
    name,
    get size() {
      return entries.size;
    },
    get(key: string): V | undefined {
      const entry = entries.get(key);
      if (!entry) {
        misses += 1;
        return undefined;
      }
      const timestamp = now();
      if (entry.expiresAt <= timestamp) {
        entries.delete(key);
        totalBytes = Math.max(0, totalBytes - entry.bytes);
        expirations += 1;
        misses += 1;
        return undefined;
      }
      // LRU：命中后移至队尾
      entries.delete(key);
      entries.set(key, entry);
      hits += 1;
      return entry.value;
    },
    async getOrCompute(
      key: string,
      loader: () => Promise<V>,
      computeOptions?: { ttlMs?: number; bypassCache?: boolean },
    ): Promise<V> {
      if (!computeOptions?.bypassCache) {
        const cached = cache.get(key);
        if (cached !== undefined) return cached;
      }
      const existingFlight = inFlight.get(key);
      if (existingFlight) return existingFlight;
      const promise = (async () => {
        const value = await loader();
        cache.set(key, value, computeOptions?.ttlMs);
        return value;
      })().finally(() => {
        if (inFlight.get(key) === promise) inFlight.delete(key);
      });
      inFlight.set(key, promise);
      return promise;
    },
    has(key: string): boolean {
      const entry = entries.get(key);
      if (!entry) return false;
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        totalBytes = Math.max(0, totalBytes - entry.bytes);
        expirations += 1;
        return false;
      }
      return true;
    },
    set(key: string, value: V, overrideTtlMs?: number): boolean {
      const ttl = overrideTtlMs ?? defaultTtlMs;
      if (!Number.isFinite(ttl) || ttl <= 0) {
        removeEntry(key);
        return false;
      }
      const bytes = sizeOf ? Math.max(0, Math.floor(sizeOf(value))) : 0;
      if (maxBytes !== undefined && bytes > maxBytes) {
        removeEntry(key);
        oversizedSkips += 1;
        return false;
      }

      const timestamp = now();
      removeEntry(key);

      if (
        entries.size >= maxEntries ||
        (maxBytes !== undefined && totalBytes + bytes > maxBytes)
      ) {
        pruneAt(timestamp);
      }

      while (
        entries.size > 0 &&
        (entries.size >= maxEntries ||
          (maxBytes !== undefined && totalBytes + bytes > maxBytes))
      ) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        removeEntry(oldestKey);
        evictions += 1;
      }

      entries.set(key, {
        value,
        expiresAt: timestamp + Math.floor(ttl),
        bytes,
      });
      totalBytes += bytes;
      sets += 1;
      return true;
    },
    delete(key: string): boolean {
      return removeEntry(key);
    },
    clear(): void {
      entries.clear();
      inFlight.clear();
      totalBytes = 0;
    },
    prune(atNow?: number): number {
      return pruneAt(atNow ?? now());
    },
    stats(): BoundedCacheStats {
      const lookups = hits + misses;
      return {
        name,
        size: entries.size,
        maxEntries,
        totalBytes,
        maxBytes: maxBytes ?? null,
        ttlMs: defaultTtlMs,
        hits,
        misses,
        hitRate: lookups > 0 ? Number((hits / lookups).toFixed(4)) : null,
        sets,
        evictions,
        expirations,
        oversizedSkips,
      };
    },
  };

  if (options.register !== false) {
    getRegistry().set(name, {
      stats: () => cache.stats(),
      prune: () => cache.prune(),
      clear: () => cache.clear(),
    });
  }

  return cache;
}

export function listBoundedCacheStats(): BoundedCacheStats[] {
  return [...getRegistry().values()]
    .map((handle) => handle.stats())
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function pruneAllBoundedCaches(): { cachesChecked: number; entriesPruned: number } {
  const handles = [...getRegistry().values()];
  let entriesPruned = 0;
  for (const handle of handles) {
    entriesPruned += handle.prune();
  }
  return { cachesChecked: handles.length, entriesPruned };
}

export function unregisterBoundedCache(name: string): void {
  getRegistry().delete(name);
}

/** 通用 JSON 字节估算，适合带 maxBytes 预算的大对象缓存。 */
export function estimateJsonBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value));
  } catch {
    return 0;
  }
}
