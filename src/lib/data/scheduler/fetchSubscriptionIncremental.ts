import { SourceAdapterKind, type DataSource } from "@prisma/client";
import { fetchBisIncremental } from "./adapters/bisAdapter";
import { fetchFredIncremental, fredBootstrapObservationStart } from "./adapters/fredAdapter";
import {
  fetchOverviewIncremental,
  overviewTemplateForInstrument,
} from "./adapters/overviewXlsxAdapter";
import { fetchWorldBankIncremental } from "./adapters/worldbankAdapter";
import {
  readScrapeObject,
  resolveBulkAdapter,
  resolveRestAdapter,
} from "./adapterRegistry";
import { fetchFredCompositeIncremental } from "./fredComposite";
import { fredFastChannelFor } from "./fredFastChannel/catalog";
import { extendWithFastChannel } from "./fredFastChannel/fetchFastChannel";
import { fiscalCompositeSpec } from "./fiscalCompositeFred";
import { usovCompositeSpec } from "./usovCompositeFred";
import type { SubscriptionWithRelations } from "./runSubscription";
import type { FetchIncrementalResult } from "./types";
import { parseReleaseRule } from "./releaseRule";
import { fredReleaseIdsForPackage } from "./fredReleaseCalendar/catalog";

function minIntervalMs(source: DataSource): number {
  const rl = source.rateLimit as { minIntervalMs?: number } | null;
  return typeof rl?.minIntervalMs === "number" ? rl.minIntervalMs : 500;
}

/** Real-estate client throttles each actual HTTP request by 5s. Cached package
 * members are not new source requests; delaying 474 of them costs ~40 minutes.
 * Keep stronger source limits and all other providers unchanged. */
export function dispatchDelayMs(source: DataSource, metadata?: unknown): number {
  const interval = minIntervalMs(source);
  return source.id === "nbs-realestate" &&
    readScrapeObject(metadata)?.provider === "nbs_realestate" &&
    interval <= 5_000
    ? 0
    : interval;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function readWorldBankOptions(metadata: unknown):
  | { annualObservationDate?: "year_start" | "year_end"; historyStartYear?: number }
  | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const wb = (metadata as Record<string, unknown>).worldbank;
  if (!wb || typeof wb !== "object") return undefined;
  const row = wb as Record<string, unknown>;
  return {
    annualObservationDate:
      row.annualObservationDate === "year_end" ? "year_end" : "year_start",
    historyStartYear:
      typeof row.historyStartYear === "number" && Number.isFinite(row.historyStartYear)
        ? row.historyStartYear
        : undefined,
  };
}

/** 按 DataSource / metadata 经统一 Adapter Registry 分发增量拉取 */
export async function fetchSubscriptionIncremental(
  sub: SubscriptionWithRelations,
  fetchStart: string,
): Promise<FetchIncrementalResult> {
  if (sub.source.adapterKind === SourceAdapterKind.FRED_API) {
    const apiKey = process.env.FRED_API_KEY?.trim();
    if (!apiKey) throw new Error("未配置 FRED_API_KEY");
    await sleep(minIntervalMs(sub.source));
    const readPublication =
      Boolean(sub.releasePackageId) &&
      parseReleaseRule(sub.releasePackage?.releaseTemplate ?? sub.releaseRule).type ===
        "economic_calendar";
    const readReleaseIdentity =
      (fredReleaseIdsForPackage(sub.releasePackageId ?? "")?.length ?? 0) > 1;
    const composite =
      usovCompositeSpec(sub.instrument.code) ?? fiscalCompositeSpec(sub.instrument.code);
    if (composite) {
      return fetchFredCompositeIncremental(
        composite,
        apiKey,
        fetchStart,
        readPublication,
        readReleaseIdentity,
      );
    }
    const fred = await fetchFredIncremental(
      sub.sourceSeriesKey,
      apiKey,
      fredBootstrapObservationStart(fetchStart, sub.instrument.metadata),
      undefined,
      readPublication,
      readReleaseIdentity,
    );
    // H.15 / TIPS / VIX 等：原发布机构当天就公布同一组数字，补上 FRED 还没转载的最新几天
    const fastChannel = fredFastChannelFor(sub.sourceSeriesKey);
    return fastChannel
      ? extendWithFastChannel(sub.sourceSeriesKey, fastChannel, fred, fetchStart)
      : fred;
  }

  if (sub.source.adapterKind === SourceAdapterKind.REST_API) {
    await sleep(dispatchDelayMs(sub.source, sub.instrument.metadata));
    const scrape = readScrapeObject(sub.instrument.metadata);
    const resolved = resolveRestAdapter(sub.source.id, sub.sourceId, scrape);
    if (resolved) {
      return resolved.handler({ sub, fetchStart, scrape });
    }
    return fetchBisIncremental(sub.sourceSeriesKey, fetchStart);
  }

  if (sub.source.adapterKind === SourceAdapterKind.WORLD_BANK_API) {
    await sleep(minIntervalMs(sub.source));
    return fetchWorldBankIncremental(
      sub.sourceSeriesKey,
      fetchStart,
      readWorldBankOptions(sub.instrument.metadata),
    );
  }

  if (sub.source.adapterKind === SourceAdapterKind.BULK_FILE) {
    const scrape = readScrapeObject(sub.instrument.metadata);
    const resolved = resolveBulkAdapter(scrape);
    if (resolved) {
      return resolved.handler({ sub, fetchStart, scrape });
    }
    const template = overviewTemplateForInstrument(sub.instrument.code);
    if (!template) {
      throw new Error(`BULK_FILE 未识别仪器 ${sub.instrument.code}`);
    }
    return fetchOverviewIncremental(template, sub.instrument.code, fetchStart);
  }

  if (sub.source.adapterKind === SourceAdapterKind.MANUAL) {
    throw new Error("MANUAL 订阅需人工更新或通过 sync_one --force 跳过");
  }

  throw new Error(`尚未实现适配器：${sub.source.adapterKind}`);
}
