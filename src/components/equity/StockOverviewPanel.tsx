"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useTr } from "@/i18n/TextProvider";
import type { Tr } from "@/i18n/text";
import { formatCompactMoney } from "@/lib/equity/formatFundamentalsDisplay";
import type { StockOverviewPayload } from "@/lib/equity/stockOverview";

const overviewClientCache = new Map<string, StockOverviewPayload>();

function formatPriceUsd(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `$${v.toFixed(2)}`;
}

function formatRange52w(r: { low: number; high: number } | null | undefined): string {
  if (!r) return "—";
  return `$${r.low.toFixed(2)} - $${r.high.toFixed(2)}`;
}

function formatEmployees(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US");
}

function formatBeta(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(2);
}

function formatDividend(lastDividend: number | null, yieldRatio: number | null): string {
  if (lastDividend == null || !Number.isFinite(lastDividend) || lastDividend <= 0) return "—";
  const base = `$${lastDividend.toFixed(2)}`;
  if (yieldRatio != null && Number.isFinite(yieldRatio) && yieldRatio > 0) {
    return `${base} (${(yieldRatio * 100).toFixed(2)}%)`;
  }
  return base;
}

function styleLabel(style: "cyclical" | "defensive" | "both" | null, tr: Tr): string | null {
  if (style === "cyclical") return tr("周期");
  if (style === "defensive") return tr("防御");
  if (style === "both") return tr("周期/防御兼具");
  return null;
}

function securityKindLabel(kind: StockOverviewPayload["identity"]["securityKind"], tr: Tr): string | null {
  if (kind === "adr") return "ADR";
  if (kind === "etf") return "ETF";
  if (kind === "fund") return tr("基金");
  return null;
}

function formatFiscalEndDisplay(raw: string | null, isZh: boolean, tr: Tr): string {
  if (!raw) return "—";
  const m = raw.match(/^(\d{2})-(\d{2})$/);
  if (!m) return raw;
  if (isZh) return tr("{month}月{day}日", { month: String(Number(m[1])), day: String(Number(m[2])) });
  return raw;
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function StockOverviewPanel({
  symbol,
  onSwitchToFundamentals,
}: {
  symbol: string;
  onSwitchToFundamentals?: () => void;
}) {
  const tr = useTr();
  const locale = useLocale();
  const isZh = locale === "zh";

  const [data, setData] = useState<StockOverviewPayload | null>(
    () => overviewClientCache.get(symbol) ?? null,
  );
  const [loading, setLoading] = useState<boolean>(() => !overviewClientCache.has(symbol));
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [showEnOriginal, setShowEnOriginal] = useState(false);

  useEffect(() => {
    setExpanded(false);
    setShowEnOriginal(false);
    const cached = overviewClientCache.get(symbol);
    if (cached) {
      setData(cached);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);

    fetch(`/api/equity/stocks/${encodeURIComponent(symbol)}/overview`, { cache: "no-store" })
      .then(async (r) => {
        const json = (await r.json()) as StockOverviewPayload & { error?: string };
        if (!r.ok) throw new Error(json.error ?? tr("公司基本信息加载失败"));
        overviewClientCache.set(symbol, json);
        if (!cancelled) setData(json);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : tr("公司基本信息加载失败"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, tr]);

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <div className="h-36 animate-pulse rounded-md border border-fs-border bg-fs-elevated/30" />
        <div className="h-32 animate-pulse rounded-md border border-fs-border bg-fs-elevated/30" />
        <div className="h-44 animate-pulse rounded-md border border-fs-border bg-fs-elevated/30" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
        {error ?? tr("暂无公司基本信息")}
      </div>
    );
  }

  const { identity, classification, business, snapshot, corporate, peers, meta } = data;
  const gics = classification.gics;
  const kindTag = securityKindLabel(identity.securityKind, tr);
  const industryStyleText = styleLabel(gics?.industryStyle ?? null, tr);

  // 公司主标题与副标题随界面语言自适应
  const primaryCompanyName = isZh
    ? (identity.nameZh ?? identity.shortNameZh ?? identity.legalNameEn ?? identity.name)
    : (identity.legalNameEn ?? identity.name);
  const secondaryCompanyName = isZh
    ? (() => {
        const en = identity.legalNameEn ?? identity.name;
        return en && en !== primaryCompanyName ? en : null;
      })()
    : null;

  // 主营业务介绍随语言选择切换（中文优先中文，英文优先英文）
  const hasZhDesc = Boolean(business.descriptionZh);
  const hasEnDesc = Boolean(business.descriptionEn);
  const activeDescription = isZh
    ? showEnOriginal && hasEnDesc
      ? business.descriptionEn
      : (business.descriptionZh ?? business.descriptionEn)
    : (business.descriptionEn ?? business.descriptionZh);
  const showingFallbackEnInZh = isZh && !hasZhDesc && hasEnDesc;
  const showingFallbackZhInEn = !isZh && !hasEnDesc && hasZhDesc;
  const isLongDesc = (activeDescription?.length ?? 0) > 260;

  const incorporationDisplay = isZh
    ? (corporate.incorporatedZh ?? corporate.stateOfIncorporation ?? "—")
    : (corporate.stateOfIncorporation ?? corporate.incorporatedZh ?? "—");

  const profileRows: { label: string; value: string; href?: string; mono?: boolean }[] = [
    { label: tr("首席执行官 (CEO)"), value: corporate.ceo ?? "—" },
    ...(corporate.chairman && corporate.chairman !== corporate.ceo
      ? [{ label: tr("董事长"), value: corporate.chairman }]
      : []),
    { label: tr("总部地址"), value: corporate.headquarters ?? "—" },
    { label: tr("注册地"), value: incorporationDisplay },
    { label: tr("财年截止日"), value: formatFiscalEndDisplay(corporate.fiscalYearEnd, isZh, tr) },
    { label: tr("SEC 申报等级"), value: corporate.filerCategory ?? "—" },
    ...(snapshot.foundedDate ? [{ label: tr("成立时间"), value: snapshot.foundedDate }] : []),
    { label: tr("联系电话"), value: corporate.phone ?? "—" },
    {
      label: "CIK",
      value: corporate.cik ?? "—",
      href: corporate.secBrowseUrl ?? undefined,
      mono: true,
    },
    { label: "CUSIP", value: corporate.cusip ?? "—", mono: true },
    { label: "ISIN", value: corporate.isin ?? "—", mono: true },
    { label: "EIN", value: corporate.ein ?? "—", mono: true },
    {
      label: tr("公司官网"),
      value: corporate.website ? hostFromUrl(corporate.website) : "—",
      href: corporate.website ?? undefined,
    },
    ...(corporate.irUrl && corporate.irUrl !== corporate.website
      ? [
          {
            label: tr("投资者关系"),
            value: hostFromUrl(corporate.irUrl),
            href: corporate.irUrl,
          },
        ]
      : []),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* 1. 公司名片与关键快照 */}
      <section className="rounded-md border border-fs-border">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-fs-border bg-fs-elevated/40 px-3 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <h2 className="text-base font-semibold text-fs-text">{primaryCompanyName}</h2>
              {isZh && identity.shortNameZh && identity.shortNameZh !== primaryCompanyName ? (
                <span className="text-xs text-fs-muted">
                  ({identity.shortNameZh})
                </span>
              ) : null}
              <span className="font-mono text-xs text-fs-muted">{identity.symbol}</span>
            </div>
            {secondaryCompanyName ? (
              <div className="mt-0.5 text-xs text-fs-muted">{secondaryCompanyName}</div>
            ) : null}
            {identity.formerNames.length > 0 ? (
              <div className="mt-1 text-xs text-fs-muted">
                {tr("曾用名")}：
                {identity.formerNames
                  .slice(0, 3)
                  .map((f) => (f.to ? `${f.name} (${f.to.slice(0, 4)})` : f.name))
                  .join(" / ")}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {identity.isSp500 ? (
              <span className="rounded bg-fs-accent-soft px-2 py-0.5 font-medium text-fs-accent-text">
                S&amp;P 500
              </span>
            ) : null}
            {identity.exchangeFullName || identity.exchange ? (
              <span className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-text">
                {identity.exchangeFullName ?? identity.exchange}
              </span>
            ) : null}
            {identity.currency ? (
              <span className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-muted">
                {identity.currency}
              </span>
            ) : null}
            {kindTag ? (
              <span className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-muted">
                {kindTag}
              </span>
            ) : null}
            {identity.isActivelyTrading === false ? (
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-300">
                {tr("非活跃交易")}
              </span>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6">
          <KpiTile
            label={tr("总市值")}
            value={formatCompactMoney(snapshot.marketCap)}
          />
          <KpiTile
            label={tr("最新收盘")}
            value={formatPriceUsd(snapshot.price)}
          />
          <KpiTile
            label={tr("52周区间")}
            value={formatRange52w(snapshot.range52w)}
          />
          <KpiTile
            label="Beta"
            value={formatBeta(snapshot.beta)}
          />
          <KpiTile
            label={tr("年度股息")}
            value={formatDividend(snapshot.lastDividend, snapshot.dividendYield)}
          />
          <KpiTile
            label={tr("员工数 / 上市")}
            value={
              snapshot.fullTimeEmployees != null
                ? formatEmployees(snapshot.fullTimeEmployees)
                : (snapshot.ipoDate ?? "—")
            }
            subValue={
              snapshot.fullTimeEmployees != null && snapshot.ipoDate
                ? tr("上市 {date}", { date: snapshot.ipoDate })
                : undefined
            }
          />
        </div>
      </section>

      {/* 2. 行业归属与业务定位 */}
      <section className="rounded-md border border-fs-border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fs-border bg-fs-elevated/40 px-3 py-2">
          <span className="text-sm font-medium text-fs-text">{tr("行业归属与分类")}</span>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {gics?.sectorEtf ? (
              <Link
                href={`/markets?symbol=${encodeURIComponent(gics.sectorEtf)}`}
                className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-muted hover:text-fs-accent-text"
              >
                {tr("板块 ETF：{etf}", { etf: gics.sectorEtf })}
              </Link>
            ) : null}
            {industryStyleText ? (
              <span className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-muted">
                {industryStyleText}
              </span>
            ) : null}
            {classification.statementProfile ? (
              <span className="rounded border border-fs-border bg-fs-bg px-2 py-0.5 text-fs-muted">
                {tr("报表口径：{name}", { name: tr(classification.statementProfile.nameZh) })}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-3 p-3">
          {gics ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("大行业 (GICS Sector)")}</div>
                <Link
                  href={`/equity/sectors/${encodeURIComponent(gics.sectorSlug)}`}
                  className="mt-0.5 block text-sm font-medium text-fs-accent-text hover:underline"
                >
                  {isZh ? `${gics.sectorNameZh} (${gics.sector})` : gics.sector}
                </Link>
              </div>
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("行业组 (Industry Group)")}</div>
                <div className="mt-0.5 text-sm font-medium text-fs-text">
                  {gics.industryGroup ?? "—"}
                </div>
              </div>
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("行业 (Industry)")}</div>
                {gics.industry && gics.industrySlug ? (
                  <Link
                    href={`/equity/sectors/${encodeURIComponent(gics.sectorSlug)}/industries/${encodeURIComponent(gics.industrySlug)}`}
                    className="mt-0.5 block text-sm font-medium text-fs-accent-text hover:underline"
                  >
                    {gics.industry}
                  </Link>
                ) : (
                  <div className="mt-0.5 text-sm font-medium text-fs-text">
                    {gics.industry ?? "—"}
                  </div>
                )}
              </div>
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("子行业 (Sub-Industry)")}</div>
                <div className="mt-0.5 text-sm font-medium text-fs-text">
                  {gics.subIndustry ?? "—"}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("大行业（参考）")}</div>
                <div className="mt-0.5 text-sm font-medium text-fs-text">
                  {classification.fmpFallback?.sector ?? tr("未纳入标普 500 GICS 目录")}
                </div>
              </div>
              <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
                <div className="text-[11px] text-fs-muted">{tr("细分行业（参考）")}</div>
                <div className="mt-0.5 text-sm font-medium text-fs-text">
                  {isZh
                    ? (classification.eastmoneyIndustryZh ?? classification.fmpFallback?.industry ?? "—")
                    : (classification.fmpFallback?.industry ?? "—")}
                </div>
              </div>
            </div>
          )}

          {classification.sic || (isZh && classification.eastmoneyIndustryZh && gics) ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fs-muted">
              {classification.sic ? (
                <span>
                  {tr("SEC SIC 分类")}：
                  <span className="font-mono text-fs-text">{classification.sic.code}</span>
                  {classification.sic.description ? ` · ${classification.sic.description}` : ""}
                </span>
              ) : null}
              {isZh && classification.eastmoneyIndustryZh && gics ? (
                <span>
                  {tr("中文行业参考")}：
                  <span className="text-fs-text">{classification.eastmoneyIndustryZh}</span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* 3. 主营业务介绍 */}
      <section className="rounded-md border border-fs-border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fs-border bg-fs-elevated/40 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-fs-text">{tr("主营业务介绍")}</span>
            {isZh && hasZhDesc && !showEnOriginal && business.descriptionZhSource === "translate" ? (
              <span className="rounded bg-fs-bg px-1.5 py-0.5 text-[11px] text-fs-muted">
                {tr("参考译文")}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isZh && hasZhDesc && hasEnDesc ? (
              <button
                type="button"
                onClick={() => setShowEnOriginal((v) => !v)}
                className="text-fs-accent-text hover:underline"
              >
                {showEnOriginal ? tr("查看中文") : tr("查看英文原文")}
              </button>
            ) : null}
            {business.sec10kUrl ? (
              <a
                href={business.sec10kUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-fs-accent-text hover:underline"
              >
                {business.sec10kFiledAt
                  ? tr("最新年报 ({date}) ↗", { date: business.sec10kFiledAt })
                  : tr("SEC 年报档案 ↗")}
              </a>
            ) : null}
          </div>
        </div>

        <div className="p-3">
          {activeDescription ? (
            <>
              {showingFallbackEnInZh ? (
                <div className="mb-2 text-xs text-fs-muted">
                  {tr("暂未获取到中文简介，以下展示英文原文：")}
                </div>
              ) : null}
              {showingFallbackZhInEn ? (
                <div className="mb-2 text-xs text-fs-muted">
                  {tr("暂未获取到英文简介，以下展示中文简介：")}
                </div>
              ) : null}
              <p
                className={`whitespace-pre-line text-sm leading-relaxed text-fs-text ${
                  !expanded && isLongDesc ? "line-clamp-6 md:line-clamp-none" : ""
                }`}
              >
                {activeDescription}
              </p>
              {isLongDesc ? (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-2 text-xs text-fs-accent-text hover:underline md:hidden"
                >
                  {expanded ? tr("收起") : tr("展开全文")}
                </button>
              ) : null}
            </>
          ) : (
            <div className="text-sm text-fs-muted">
              {classification.sic?.description
                ? tr("暂无详细主营业务简介。SEC 登记行业为：{desc}。", {
                    desc: classification.sic.description,
                  })
                : tr("暂无详细主营业务简介，可点击右上角查看 SEC 年报原文。")}
            </div>
          )}

          {meta.cachedAt || meta.sources.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-fs-border/60 pt-2 text-[11px] text-fs-muted">
              {meta.sources.length > 0 ? (
                <span>{tr("数据来源：{sources}", { sources: meta.sources.join(" / ") })}</span>
              ) : null}
              {meta.cachedAt ? (
                <span>{tr("更新日期：{date}", { date: meta.cachedAt.slice(0, 10) })}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* 4. 公司档案与监管标识 */}
      <section className="rounded-md border border-fs-border">
        <div className="border-b border-fs-border bg-fs-elevated/40 px-3 py-2 text-sm font-medium text-fs-text">
          {tr("公司档案与监管标识")}
        </div>
        <dl className="grid grid-cols-1 divide-y divide-fs-border/60 sm:grid-cols-2 sm:divide-y-0">
          {profileRows.map((row) => (
            <div
              key={row.label}
              className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm sm:border-b sm:border-fs-border/60"
            >
              <dt className="shrink-0 text-xs text-fs-muted">{row.label}</dt>
              <dd
                className={`min-w-0 text-right text-xs text-fs-text ${
                  row.mono ? "font-mono" : ""
                }`}
              >
                {row.href && row.value !== "—" ? (
                  <a
                    href={row.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-fs-accent-text hover:underline"
                  >
                    {row.value} ↗
                  </a>
                ) : (
                  <span className="break-words">{row.value}</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 5. 同子行业 / 同行业代表公司速览 */}
      {peers.items.length > 0 ? (
        <section className="rounded-md border border-fs-border">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fs-border bg-fs-elevated/40 px-3 py-2">
            <span className="text-sm font-medium text-fs-text">
              {peers.scope === "sub-industry"
                ? tr("同子行业公司速览")
                : tr("同行业公司速览")}
              {peers.scopeLabel ? (
                <span className="ml-2 text-xs font-normal text-fs-muted">
                  {peers.scopeLabel} · {tr("共 {count} 家同行", { count: peers.totalCount })}
                </span>
              ) : null}
            </span>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {gics?.sectorSlug && gics?.industrySlug ? (
                <Link
                  href={`/equity/sectors/${encodeURIComponent(gics.sectorSlug)}/industries/${encodeURIComponent(gics.industrySlug)}`}
                  className="text-fs-accent-text hover:underline"
                >
                  {tr("查看完整行业页 →")}
                </Link>
              ) : null}
              {onSwitchToFundamentals ? (
                <button
                  type="button"
                  onClick={onSwitchToFundamentals}
                  className="text-fs-accent-text hover:underline"
                >
                  {tr("对比同行财务 →")}
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
            {peers.items.map((peer) => (
              <Link
                key={peer.symbol}
                href={`/equity/stocks/${encodeURIComponent(peer.symbol)}`}
                className="flex items-center justify-between gap-2 rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2 transition-colors hover:border-fs-accent/60 hover:bg-fs-elevated/60"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-fs-text">
                    {peer.symbol}
                  </div>
                  <div className="truncate text-xs text-fs-muted">
                    {isZh && peer.shortNameZh ? peer.shortNameZh : peer.name}
                  </div>
                </div>
                {peer.marketCap != null ? (
                  <div className="shrink-0 text-xs tabular-nums text-fs-muted">
                    {formatCompactMoney(peer.marketCap)}
                  </div>
                ) : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function KpiTile({
  label,
  value,
  subValue,
}: {
  label: string;
  value: string;
  subValue?: string;
}) {
  return (
    <div className="rounded-md border border-fs-border bg-fs-elevated/30 px-3 py-2">
      <div className="text-[11px] text-fs-muted">{label}</div>
      <div className="mt-0.5 truncate text-sm font-medium tabular-nums text-fs-text">{value}</div>
      {subValue ? <div className="mt-0.5 truncate text-[10px] text-fs-muted">{subValue}</div> : null}
    </div>
  );
}
