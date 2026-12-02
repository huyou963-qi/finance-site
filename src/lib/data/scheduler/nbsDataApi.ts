/**
 * Shared National Data (data.stats.gov.cn) HTTP helpers for China NBS domains.
 *
 * CPI / PPI / GDP / FAI / industrial / retail / PMI history previously each
 * reimplemented the same Referer, User-Agent, queryIndicatorsByCid and
 * stream/esData POST body. Keep domain parsers local; route transport here.
 */
import { fetchChinaOfficial } from "./chinaOfficialProxy";

export const NBS_DATA_API_BASE =
  "https://data.stats.gov.cn/dg/website/publicrelease/web/external";
export const NBS_MONTHLY_ROOT_ID = "fc982599aa684be7969d7b90b1bd0e84"; // pragma: allowlist secret
/** Quarterly national-accounts / capacity tree id (code=2). */
export const NBS_QUARTERLY_ROOT_ID = "a94b8b7365a94874968cabbe392cf679"; // pragma: allowlist secret
/** Alternate quarterly id used by GDP esData requests. */
export const NBS_GDP_ROOT_ID = "69c574ab128a44e595cc0b24502b771b"; // pragma: allowlist secret

export const NBS_DATA_HEADERS = {
  Referer: "https://data.stats.gov.cn/dg/website/page.html",
  "User-Agent":
    process.env.NBS_USER_AGENT?.trim() || "finance-site-data-scheduler/1.0",
} as const;

export type NbsPeriodKind = "monthly" | "quarterly" | "annual";

export type NbsEsDataRequest = {
  cid: string;
  indicatorIds: readonly string[];
  startYear: number;
  endYear?: number;
  period: NbsPeriodKind;
  rootId?: string; // pragma: allowlist secret
  /** Extra headers (e.g. WAF cookie from FAI). */
  headers?: Record<string, string>;
  timeoutMs?: number;
  context?: string;
};

function periodRange(period: NbsPeriodKind, startYear: number, endYear: number): string[] {
  if (period === "quarterly") return [`${startYear}01SS-${endYear}04SS`];
  if (period === "annual") return [`${startYear}YY-${endYear}YY`];
  return [`${startYear}01MM-${endYear}12MM`];
}

function defaultTreeId(period: NbsPeriodKind): string {
  if (period === "quarterly") return NBS_QUARTERLY_ROOT_ID; // pragma: allowlist secret
  return NBS_MONTHLY_ROOT_ID; // pragma: allowlist secret
}

async function parseJsonResponse(response: Response, context: string): Promise<unknown> {
  const raw = await response.text();
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    const preview = raw.replace(/\s+/g, " ").slice(0, 160);
    throw new Error(
      `${context} 返回非 JSON（${response.headers.get("content-type") ?? "unknown"}）：${preview}`,
    );
  }
}

/** GET JSON with optional one retry when the body is not JSON (WAF HTML). */
export async function nbsDataGetJson<T = unknown>(
  pathOrUrl: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number; context?: string; retries?: number },
): Promise<T> {
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${NBS_DATA_API_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
  const context = opts?.context ?? `国家数据 GET ${url}`;
  const retries = opts?.retries ?? 1;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const response = await fetchChinaOfficial(url, {
      headers: { ...NBS_DATA_HEADERS, ...(opts?.headers ?? {}) },
      signal: AbortSignal.timeout(opts?.timeoutMs ?? 30_000),
    });
    if (!response.ok) throw new Error(`${context} HTTP ${response.status}`);
    try {
      return (await parseJsonResponse(response, context)) as T;
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export type NbsIndicatorRow = { _id?: string; i_showname?: string };

export async function nbsQueryIndicatorsByCid(
  cid: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number; context?: string },
): Promise<NbsIndicatorRow[]> {
  const payload = await nbsDataGetJson<{ data?: { list?: NbsIndicatorRow[] } }>(
    `/new/queryIndicatorsByCid?cid=${cid}`,
    {
      ...opts,
      context: opts?.context ?? `国家数据指标目录 ${cid}`,
    },
  );
  if (!Array.isArray(payload.data?.list)) {
    throw new Error(`${opts?.context ?? "国家数据"}：${cid} 缺少指标目录`);
  }
  return payload.data.list;
}

/** POST stream/esData for one cid + indicator id list. */
export async function nbsFetchEsData(request: NbsEsDataRequest): Promise<unknown> {
  const endYear = request.endYear ?? new Date().getUTCFullYear() + 1;
  const rootId = request.rootId ?? defaultTreeId(request.period); // pragma: allowlist secret
  const context = request.context ?? `国家数据历史 ${request.cid}`;
  const response = await fetchChinaOfficial(`${NBS_DATA_API_BASE}/stream/esData`, {
    method: "POST",
    headers: {
      ...NBS_DATA_HEADERS,
      ...(request.headers ?? {}),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      cid: request.cid,
      indicatorIds: [...request.indicatorIds],
      das: [{ text: "全国", value: "000000000000" }],
      dts: periodRange(request.period, request.startYear, endYear),
      showType: "1",
      rootId, // pragma: allowlist secret
    }),
    signal: AbortSignal.timeout(request.timeoutMs ?? 90_000),
  });
  if (!response.ok) throw new Error(`${context} HTTP ${response.status}: ${request.cid}`);
  return parseJsonResponse(response, context);
}

export type NbsParseBounds = { min?: number; max?: number };

export type NbsEsParseOpts = NbsParseBounds & {
  context?: string;
  /** Per-indicator bounds override the shared min/max (needed when one payload mixes units). */
  boundsById?: Readonly<Record<string, NbsParseBounds>>;
};

function resolveBounds(
  id: string,
  opts: NbsEsParseOpts | undefined,
): { min: number; max: number } {
  const perId = opts?.boundsById?.[id];
  return {
    min: perId?.min ?? opts?.min ?? Number.NEGATIVE_INFINITY,
    max: perId?.max ?? opts?.max ?? Number.POSITIVE_INFINITY,
  };
}

/** Parse YYYYMM MM periods from a standard esData payload into points by indicator id. */
export function parseNbsMonthlyEsData(
  payload: unknown,
  ids: readonly string[],
  opts?: NbsEsParseOpts,
): Map<string, { obsDate: Date; value: number }[]> {
  const response = payload as {
    data?: Array<{ code?: unknown; values?: Array<{ _id?: unknown; value?: unknown }> }>;
  };
  const context = opts?.context ?? "国家数据";
  if (!Array.isArray(response.data)) throw new Error(`${context}：响应缺少 data`);
  const out = new Map(ids.map((id) => [id, [] as { obsDate: Date; value: number }[]]));
  for (const period of response.data) {
    const match = /^(\d{4})(\d{2})MM$/.exec(String(period.code ?? ""));
    if (!match) continue;
    const obsDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
    for (const row of period.values ?? []) {
      const id = typeof row._id === "string" ? row._id : "";
      if (!out.has(id) || row.value == null || row.value === "") continue;
      const value = typeof row.value === "number" ? row.value : Number(row.value);
      const { min, max } = resolveBounds(id, opts);
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`${context}：${period.code} 数值异常 ${String(row.value)}`);
      }
      out.get(id)!.push({ obsDate, value });
    }
  }
  for (const [id, points] of out) {
    const deduped = new Map(points.map((point) => [point.obsDate.getTime(), point]));
    out.set(
      id,
      [...deduped.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()),
    );
  }
  return out;
}

/** Parse YYYYYY annual periods from an esData payload (obsDate = Jan 1 UTC). */
export function parseNbsAnnualEsData(
  payload: unknown,
  ids: readonly string[],
  opts?: NbsEsParseOpts,
): Map<string, { obsDate: Date; value: number }[]> {
  const response = payload as {
    data?: Array<{ code?: unknown; values?: Array<{ _id?: unknown; value?: unknown }> }>;
  };
  const context = opts?.context ?? "国家数据";
  if (!Array.isArray(response.data)) throw new Error(`${context}：响应缺少 data`);
  const out = new Map(ids.map((id) => [id, [] as { obsDate: Date; value: number }[]]));
  for (const period of response.data) {
    const match = /^(\d{4})YY$/.exec(String(period.code ?? ""));
    if (!match) continue;
    const obsDate = new Date(Date.UTC(Number(match[1]), 0, 1));
    for (const row of period.values ?? []) {
      const id = typeof row._id === "string" ? row._id : "";
      if (!out.has(id) || row.value == null || row.value === "") continue;
      const value = typeof row.value === "number" ? row.value : Number(row.value);
      const { min, max } = resolveBounds(id, opts);
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`${context}：${period.code} 数值异常 ${String(row.value)}`);
      }
      out.get(id)!.push({ obsDate, value });
    }
  }
  for (const [id, points] of out) {
    const deduped = new Map(points.map((point) => [point.obsDate.getTime(), point]));
    out.set(
      id,
      [...deduped.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()),
    );
  }
  return out;
}

/** Parse YYYYQn SS periods from a quarterly esData payload. */
export function parseNbsQuarterlyEsData(
  payload: unknown,
  ids: readonly string[],
  opts?: NbsEsParseOpts,
): Map<string, { obsDate: Date; value: number }[]> {
  const response = payload as {
    data?: Array<{ code?: unknown; values?: Array<{ _id?: unknown; value?: unknown }> }>;
  };
  const context = opts?.context ?? "国家数据";
  if (!Array.isArray(response.data)) throw new Error(`${context}：响应缺少 data`);
  const out = new Map(ids.map((id) => [id, [] as { obsDate: Date; value: number }[]]));
  for (const period of response.data) {
    const match = /^(\d{4})0([1-4])SS$/.exec(String(period.code ?? ""));
    if (!match) continue;
    const year = Number(match[1]);
    const quarter = Number(match[2]);
    const obsDate = new Date(Date.UTC(year, quarter * 3 - 1, 1));
    for (const row of period.values ?? []) {
      const id = typeof row._id === "string" ? row._id : "";
      if (!out.has(id) || row.value == null || row.value === "") continue;
      const value = typeof row.value === "number" ? row.value : Number(row.value);
      const { min, max } = resolveBounds(id, opts);
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new Error(`${context}：${period.code} 数值异常 ${String(row.value)}`);
      }
      out.get(id)!.push({ obsDate, value });
    }
  }
  for (const [id, points] of out) {
    const deduped = new Map(points.map((point) => [point.obsDate.getTime(), point]));
    out.set(
      id,
      [...deduped.values()].sort((a, b) => a.obsDate.getTime() - b.obsDate.getTime()),
    );
  }
  return out;
}
