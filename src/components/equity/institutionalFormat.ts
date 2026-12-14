import type { Tr } from "@/i18n/text";
import type { PositionAction } from "@/lib/equity/institutional/effectivePortfolio";
import type { ManagerType } from "@/lib/equity/institutional/featuredManagers";

export function fmtUsdCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function fmtSharesCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}K`;
  return `${sign}${abs.toFixed(0)}`;
}

export function fmtPct(v: number | null | undefined, signed = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = signed && v > 0 ? "+" : "";
  return `${sign}${(v * 100).toFixed(2)}%`;
}

export function fmtPp(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}pp`;
}

export function managerTypeLabel(type: ManagerType | null | undefined, tr: Tr): string {
  switch (type) {
    case "passive":
      return tr("被动巨头");
    case "active_long":
      return tr("主动长线");
    case "hedge_fund":
      return tr("对冲基金");
    case "bank_wealth":
      return tr("银行资管");
    case "sovereign":
      return tr("主权养老");
    default:
      return tr("其他机构");
  }
}

export function actionLabel(action: PositionAction, tr: Tr): string {
  switch (action) {
    case "new":
      return tr("新建仓");
    case "add":
      return tr("加仓");
    case "trim":
      return tr("减仓");
    case "sold":
      return tr("清仓");
    case "unchanged":
      return tr("不变");
    case "reappeared":
      return tr("恢复持仓");
  }
}

export function actionBadgeClass(action: PositionAction): string {
  switch (action) {
    case "new":
      return "bg-emerald-500/20 text-emerald-500";
    case "add":
      return "bg-emerald-500/12 text-emerald-500";
    case "trim":
      return "bg-amber-500/15 text-amber-500";
    case "sold":
      return "bg-red-500/15 text-red-400";
    case "unchanged":
      return "bg-fs-elevated text-fs-muted";
    case "reappeared":
      return "bg-sky-500/15 text-sky-400";
  }
}

export function signedColorClass(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return "text-fs-muted";
  return v > 0 ? "text-emerald-500" : "text-red-400";
}
