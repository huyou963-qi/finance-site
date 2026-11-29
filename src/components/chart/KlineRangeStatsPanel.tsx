"use client";

import { useCallback, useRef, useState } from "react";
import type { KlineRangeStatsResult } from "@/lib/chart/klineRangeStats";
import type { LayerRangeStatsResult } from "@/lib/chart/layerRangeStats";
import { useTr } from "@/i18n/TextProvider";
import { useLocale } from "next-intl";
import { formatCompactNumber } from "@/lib/i18n/format";

function fmtPrice(x: number): string {
  if (!Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  if (a >= 1000) return x.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  if (a >= 1) return x.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  return x.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
}

function fmtVolZh(v: number, locale: string): string {
  if (!Number.isFinite(v) || v <= 0) return "—";
  if (locale === "en") return formatCompactNumber(v, "en", 3);
  if (v >= 1e8) return `${(v / 1e8).toFixed(3)} 亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(3)} 万`;
  return v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}

type Props = {
  stats: KlineRangeStatsResult;
  /** 叠加资产 / 运算层统计（可空） */
  layerStats?: LayerRangeStatsResult[];
  /** 如「区间统计」「区间统计2」 */
  title: string;
  /** 标题与边框强调色（与 K 线区间两端竖线一致） */
  accentColor: string;
  /** 与主图 K 线涨跌配色一致 */
  upColor?: string;
  downColor?: string;
  /** 未手动拖动时，相对默认位置的纵向错位（多区间错开弹窗） */
  stackOffsetPx?: number;
  onClose: () => void;
};

export function KlineRangeStatsPanel({
  stats,
  layerStats = [],
  title,
  accentColor,
  upColor = "#ef5350",
  downColor = "#26a69a",
  stackOffsetPx = 0,
  onClose,
}: Props) {
  const tr = useTr();
  const locale = useLocale();
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const changeColor = stats.changePct >= 0 ? upColor : downColor;

  const handleDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const node = panelRef.current;
      if (!node) return;
      e.preventDefault();
      const rect = node.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);

      const clamp = (left: number, top: number) => {
        const w = node.offsetWidth;
        const h = node.offsetHeight;
        const pad = 6;
        return {
          left: Math.max(pad, Math.min(left, window.innerWidth - w - pad)),
          top: Math.max(pad, Math.min(top, window.innerHeight - h - pad)),
        };
      };

      setPos(clamp(e.clientX - offsetX, e.clientY - offsetY));

      const onMove = (ev: PointerEvent) => {
        setPos(clamp(ev.clientX - offsetX, ev.clientY - offsetY));
      };
      const onUp = (ev: PointerEvent) => {
        el.releasePointerCapture(ev.pointerId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [],
  );

  return (
    <div
      ref={panelRef}
      className={`pointer-events-auto fixed z-[100] w-[min(96vw,420px)] rounded-lg border border-fs-border bg-fs-bg/95 px-4 py-3 text-fs-text shadow-xl backdrop-blur-sm ${
        pos ? "" : "left-1/2 -translate-x-1/2"
      }`}
      style={
        pos
          ? {
              left: pos.left,
              top: pos.top,
              borderColor: accentColor,
              boxShadow: `0 12px 40px rgba(0,0,0,0.12), 0 0 0 1px ${accentColor}33`,
            }
          : {
              left: "50%",
              top: stackOffsetPx
                ? `calc(22% + ${stackOffsetPx}px)`
                : "22%",
              transform: "translate(-50%, 0)",
              borderColor: accentColor,
              boxShadow: `0 12px 40px rgba(0,0,0,0.12), 0 0 0 1px ${accentColor}33`,
            }
      }
      role="dialog"
      aria-label={tr(title)}
    >
      <div
        className="mb-3 flex cursor-move touch-none select-none items-start justify-between gap-2 border-b border-fs-border pb-2"
        onPointerDown={handleDragStart}
      >
        <h3 className="text-sm font-semibold" style={{ color: accentColor }}>
          {tr(title)}
        </h3>
        <button
          type="button"
          onClick={onClose}
          onPointerDown={(e) => e.stopPropagation()}
          className="cursor-pointer rounded px-2 py-0.5 text-xs text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
        >{tr("关闭")}</button>
      </div>

      <div className="mb-3 grid gap-1 text-[11px] text-fs-muted">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span>{tr("开始：")}<span className="text-fs-text">{stats.startLabel}</span>
          </span>
          <span>{tr("结束：")}<span className="text-fs-text">{stats.endLabel}</span>
          </span>
        </div>
        <div>{tr("K 线根数：")}<span className="font-mono text-fs-text">{stats.count}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px] sm:grid-cols-4">
        <Cell label={tr("区间最高")} value={fmtPrice(stats.maxHigh)} valueColor={upColor} />
        <Cell label={tr("区间最低")} value={fmtPrice(stats.minLow)} valueColor={downColor} />
        <Cell label={tr("开盘(首根)")} value={fmtPrice(stats.firstOpen)} />
        <Cell
          label={tr("收盘(末根)")}
          value={fmtPrice(stats.lastClose)}
          valueColor={changeColor}
        />

        <Cell
          label={tr("涨跌幅")}
          value={`${stats.changePct >= 0 ? "+" : ""}${stats.changePct.toFixed(2)}%`}
          valueColor={changeColor}
        />
        <Cell label={tr("振幅")} value={`${stats.amplitudePct.toFixed(2)}%`} />
        <Cell label={tr("阳线")} value={tr("{upBars} 根", { upBars: stats.upBars })} valueColor={upColor} />
        <Cell label={tr("阴线")} value={tr("{downBars} 根", { downBars: stats.downBars })} valueColor={downColor} />

        <Cell label={tr("平盘")} value={tr("{flatBars} 根", { flatBars: stats.flatBars })} valueClass="text-fs-muted" />
        <Cell
          label={tr("成交量合计")}
          value={stats.totalVolume == null ? "—" : fmtVolZh(stats.totalVolume, locale)}
          valueClass="text-fs-secondary"
        />
      </div>

      {layerStats.length > 0 ? (
        <div className="mt-3 border-t border-fs-border pt-3">
          <div className="mb-2 text-[11px] font-medium text-fs-secondary">{tr("叠加层（含运算）")}</div>
          <div className="space-y-2">
            {layerStats.map((ly) => {
              const lyColor = ly.changePct >= 0 ? upColor : downColor;
              return (
                <div
                  key={`${ly.label}-${ly.color}`}
                  className="rounded border border-fs-border/70 bg-fs-elevated/30 px-2 py-1.5"
                >
                  <div className="mb-1 flex items-center gap-1.5 text-[11px]">
                    <span
                      className="inline-block h-1.5 w-3 shrink-0 rounded-sm"
                      style={{ background: ly.color }}
                    />
                    <span className="truncate font-medium text-fs-text">
                      {tr(ly.label)}
                    </span>
                    <span className="ml-auto font-mono text-[10px] text-fs-muted">
                      {ly.count}{" "}{tr("点")}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] sm:grid-cols-4">
                    <Cell label={tr("起点")} value={fmtPrice(ly.first)} />
                    <Cell
                      label={tr("终点")}
                      value={fmtPrice(ly.last)}
                      valueColor={lyColor}
                    />
                    <Cell
                      label={tr("最高")}
                      value={fmtPrice(ly.max)}
                      valueColor={upColor}
                    />
                    <Cell
                      label={tr("最低")}
                      value={fmtPrice(ly.min)}
                      valueColor={downColor}
                    />
                    <Cell
                      label={tr("涨跌幅")}
                      value={`${ly.changePct >= 0 ? "+" : ""}${ly.changePct.toFixed(2)}%`}
                      valueColor={lyColor}
                    />
                    <Cell
                      label={tr("振幅")}
                      value={`${ly.amplitudePct.toFixed(2)}%`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <p className="mt-3 text-[10px] leading-relaxed text-fs-secondary">{tr("涨跌幅按首根开盘价与末根收盘价计算；振幅为 (区间最高 − 区间最低) / 区间最低；成交量为区间内各柱之和（无数据时可能为估算）。叠加层按与主图 K 线同日对齐的序列值统计（运算式缺日不计入）。")}</p>
    </div>
  );
}

function Cell({
  label,
  value,
  valueClass = "text-fs-text",
  valueColor,
}: {
  label: string;
  value: string;
  valueClass?: string;
  valueColor?: string;
}) {
  const tr = useTr();
  return (
    <div className="min-w-0">
      <div className="text-fs-muted">{tr(label)}</div>
      <div
        className={`truncate font-mono text-xs ${valueColor ? "" : valueClass}`}
        style={valueColor ? { color: valueColor } : undefined}
      >
        {value}
      </div>
    </div>
  );
}
