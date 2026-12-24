"use client";

import { useEffect, useRef, useState } from "react";
import {
  CHART_LAYER_MAX,
  FUNDAMENTAL_METRIC_LABEL,
  LAYER_COLORS,
  isAdvancedLayerSource,
  type AxisBinding,
  type ChartLayer,
  type FundamentalMetric,
  type LayerTransform,
} from "@/lib/chart/chartLayers";
import { AdvancedChartLayerEditor } from "./AdvancedChartLayerEditor";
import { LayerSymbolInput } from "./LayerSymbolInput";
import { requireExactLayerSymbols } from "@/lib/chart/layerSymbolSearch";
import { parseLayerExpression, stripExprTransformSuffix } from "@/lib/chart/layerExpression";
import type { UseChartLayersReturn } from "@/hooks/useChartLayers";
import { useTr } from "@/i18n/TextProvider";

const FUND_METRICS = Object.keys(FUNDAMENTAL_METRIC_LABEL) as FundamentalMetric[];

function axisToSelect(axis: AxisBinding): string {
  if (axis.mode === "right") return "right";
  if (axis.mode === "left") return "left";
  if (axis.mode === "subpane") return "subpane";
  if (axis.mode === "scale") return `scale:${axis.scaleId}`;
  return `pane:${axis.paneSlot}`;
}

function selectToAxis(v: string, layer: ChartLayer): AxisBinding {
  if (v === "right") return { mode: "right" };
  if (v === "left") return { mode: "left" };
  if (v === "subpane") return { mode: "subpane" };
  if (v.startsWith("scale:")) {
    return { mode: "scale", scaleId: v.slice(6) || `scale_${layer.id.slice(0, 6)}` };
  }
  if (v === "pane:sub1") return { mode: "pane", paneSlot: "sub1" };
  if (v === "pane:sub2") return { mode: "pane", paneSlot: "sub2" };
  if (v === "pane:overlayPane") return { mode: "pane", paneSlot: "overlayPane" };
  return { mode: "scale", scaleId: `auto_${layer.id.slice(0, 6)}` };
}

type Props = {
  primarySymbol: string;
  layersApi: UseChartLayersReturn;
  className?: string;
  inlinePanel?: boolean;
  allowAdvanced?: boolean;
};

export function ChartLayersPanel({ primarySymbol, layersApi, className, inlinePanel = false, allowAdvanced = false }: Props) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<{ mode: "series" | "calculation"; layerId?: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [addMode, setAddMode] = useState<"price" | "expr" | "fund">("price");
  const [priceSym, setPriceSym] = useState("");
  const [exprLeft, setExprLeft] = useState(primarySymbol);
  const [exprOp, setExprOp] = useState<"-" | "/">("/");
  const [exprRight, setExprRight] = useState("SPY");
  const [exprAdvanced, setExprAdvanced] = useState("");
  const [useAdvanced, setUseAdvanced] = useState(false);
  const [fundMetric, setFundMetric] = useState<FundamentalMetric>("ttmPe");
  const [fundSym, setFundSym] = useState(primarySymbol);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setExprLeft(primarySymbol);
    setFundSym(primarySymbol);
  }, [primarySymbol]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const {
    layers,
    compareMode,
    canAdd,
    derived,
    layerErrors,
    advancedErrors,
    primaryUnit,
    loadingExtra,
    addLayer,
    updateLayer,
    removeLayer,
    setCompareMode,
  } = layersApi;

  const editing = editor?.layerId ? layers.find(layer => layer.id === editor.layerId) : undefined;
  const summary =
    layers.filter((l) => l.visible).length > 0
      ? tr("{length} 层", { length: layers.filter((l) => l.visible).length })
      : tr("无叠加");

  const [validating, setValidating] = useState(false);

  const tryAdd = async () => {
    if (validating) return;
    setValidating(true);
    try {
      setFormError(null);
      if (!canAdd) {
        setFormError(tr("最多 {CHART_LAYER_MAX} 条叠加层", { CHART_LAYER_MAX }));
        return;
      }
      if (addMode === "price") {
        const sym = priceSym.trim().toUpperCase();
        if (!sym) {
          setFormError(tr("请输入标的代码"));
          return;
        }
        await requireExactLayerSymbols([sym]);
        addLayer({ kind: "price", symbol: sym, field: "close" });
        setPriceSym("");
        return;
      }
      if (addMode === "expr") {
        const rawExpr = useAdvanced
          ? exprAdvanced.trim()
          : `${exprLeft.trim().toUpperCase()} ${exprOp} ${exprRight.trim().toUpperCase()}`;
        const { expr, transformHint } = stripExprTransformSuffix(rawExpr);
        const parsed = parseLayerExpression(expr);
        if (!parsed.ok) {
          setFormError(parsed.error);
          return;
        }
        await requireExactLayerSymbols(parsed.symbols);
        addLayer(
          { kind: "expr", expr },
          transformHint ? { transform: transformHint } : undefined,
        );
        return;
      }
      const sym = fundSym.trim().toUpperCase() || primarySymbol.trim().toUpperCase();
      if (!sym) {
        setFormError(tr("请输入基本面标的"));
        return;
      }
      await requireExactLayerSymbols([sym]);
      addLayer({ kind: "fundamental", symbol: sym, metric: fundMetric });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : tr("资产校验失败"));
    } finally { setValidating(false); }
  };

  return (
    <div ref={rootRef} className={`relative flex ${inlinePanel ? "w-full flex-col items-start" : "items-center"} ${className ?? ""}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 rounded px-2 py-1 text-[11px] ${
          open
            ? "bg-fs-border text-fs-text"
            : "bg-fs-elevated text-fs-secondary hover:bg-fs-border"
        }`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={tr("多资产 / 运算 / 基本面叠加与坐标轴")}
      >
        <span className="text-fs-muted">{inlinePanel ? tr("叠加设置") : tr("叠加")}</span>
        <span
          className={
            layers.some((l) => l.visible)
              ? "font-medium text-fs-accent-text/95"
              : "text-fs-muted"
          }
        >
          {summary}
        </span>
        <span className="text-[10px] text-fs-muted" aria-hidden>
          ▾
        </span>
      </button>

      {open ? (
        <div
          role="menu"
          className={inlinePanel ? "mt-2 w-full min-w-0 rounded-md border border-fs-border bg-fs-bg p-2" : "absolute left-0 top-[calc(100%+6px)] z-[100] max-h-[min(70vh,32rem)] w-[min(92vw,24rem)] overflow-y-auto rounded-md border border-fs-border bg-fs-bg p-3 shadow-xl"}
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-fs-secondary">{tr("序列层（最多")}{" "}{CHART_LAYER_MAX}）
            </span>
            <label className="ml-auto flex items-center gap-1 text-[10px] text-fs-muted">
              <input
                type="checkbox"
                checked={compareMode}
                onChange={(e) => setCompareMode(e.target.checked)}
              />{tr("对比模式（价格指数化）")}</label>
          </div>

          {layers.length === 0 ? (
            <p className="mb-2 text-[10px] text-fs-muted">{tr("尚未添加叠加层")}</p>
          ) : (
            <ul className="mb-2 space-y-2">
              {layers.map((layer) => {
                const d = derived.find((x) => x.layerId === layer.id);
                const advanced = isAdvancedLayerSource(layer.source);
                const layerAxis = d?.axis ?? layer.axis;
                return (
                  <li
                    key={layer.id}
                    className="rounded border border-fs-border/80 bg-fs-elevated/40 p-2"
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={layer.visible}
                        onChange={(e) =>
                          updateLayer(layer.id, { visible: e.target.checked })
                        }
                        aria-label={tr("显示")}
                      />
                      <input
                        type="color"
                        value={layer.color}
                        onChange={(e) =>
                          updateLayer(layer.id, { color: e.target.value })
                        }
                        className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                        list="layer-color-presets"
                      />
                      <input
                        type="text"
                        value={layer.label}
                        onChange={(e) =>
                          updateLayer(layer.id, { label: e.target.value })
                        }
                        className="min-w-0 flex-1 rounded border border-fs-border bg-fs-bg px-1 py-0.5 text-[11px] text-fs-text"
                      />
                      {advanced && allowAdvanced ? <button type="button" className="text-xs text-fs-secondary hover:underline"
                        aria-label={tr("编辑 {label}", { label: layer.label })}
                        onClick={() => setEditor({ mode: layer.source.kind === "calculation" ? "calculation" : "series", layerId: layer.id })}>
                        {tr("编辑")}
                      </button> : null}
                      <button
                        type="button"
                        className="text-[10px] text-fs-muted hover:text-red-400"
                        onClick={() => { removeLayer(layer.id); if (editor?.layerId === layer.id) setEditor(null); }}
                      >{tr("删除")}</button>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {advanced ? <span className="text-fs-muted">
                        {tr(layerAxis.mode === "left" ? "主图左轴" : layerAxis.mode === "right" ? "主图右轴" : "独立副图")}
                        {d?.unit ? ` · ${tr(d.unit)}` : ""}
                      </span> : <>
                      <label className="flex items-center gap-1 text-fs-muted">{tr("轴")}<select
                          value={axisToSelect(layer.axis)}
                          onChange={(e) =>
                            updateLayer(layer.id, {
                              axis: selectToAxis(e.target.value, layer),
                            })
                          }
                          className="rounded border border-fs-border bg-fs-bg px-1 py-0.5 text-fs-text"
                        >
                          <option value="right">{tr("右轴")}</option>
                          <option value="left">{tr("左轴")}</option>
                          <option value={layer.axis.mode === "scale" ? `scale:${layer.axis.scaleId}` : `scale:${layer.id.slice(0, 8)}`}>{tr("独立轴")}</option>
                          <option value="pane:sub1">{tr("副图1")}</option>
                          <option value="pane:sub2">{tr("副图2")}</option>
                          <option value="pane:overlayPane">{tr("主图独立")}</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1 text-fs-muted">{tr("变换")}<select
                          value={layer.transform}
                          onChange={(e) =>
                            updateLayer(layer.id, {
                              transform: e.target.value as LayerTransform,
                            })
                          }
                          className="rounded border border-fs-border bg-fs-bg px-1 py-0.5 text-fs-text"
                        >
                          <option value="raw">{tr("原始")}</option>
                          <option value="index100">{tr("指数化100")}</option>
                          <option value="pctChange">{tr("涨跌幅%")}</option>
                        </select>
                      </label>
                      </>}
                      {d?.lastValue != null ? (
                        <span className="font-mono text-fs-secondary">{tr("最新")}{" "}{d.lastValue.toPrecision(4)}
                        </span>
                      ) : null}
                      {d?.error ? (
                        <span className="text-amber-500">{tr(d.error)}</span>
                      ) : null}
                      {d?.axisAdjusted ? <span className="text-amber-500">{tr("单位冲突，已显示在独立副图")}</span> : null}
                      {d?.timingEstimated ? <span className="text-fs-muted">{tr("含估算发布日期或修订值")}</span> : null}
                      {d?.sampleCount != null && layer.source.kind === "calculation" && layer.source.calculation.operation !== "formula" ? (
                        <span className="text-fs-muted">{tr("{count}/{window} 组有效样本", { count: d.sampleCount, window: layer.source.calculation.window })}</span>
                      ) : null}
                      {d && d.alignedCount > 0 && layer.source.kind === "calculation" && layer.source.calculation.operation === "formula" ? (
                        <span className="text-fs-muted">{tr("{count} 组对齐数据", { count: d.alignedCount })}</span>
                      ) : null}
                      {d && d.alignedCount > 0 && layer.source.kind === "expr" ? (
                        <span className="text-fs-muted">{tr("对齐")}{" "}{d.alignedCount}{" "}{tr("日")}</span>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <datalist id="layer-color-presets">
            {LAYER_COLORS.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          {allowAdvanced ? <div className="border-t border-fs-border pt-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!canAdd} onClick={() => setEditor({ mode: "series" })}
                className="rounded bg-fs-elevated px-2 py-2 text-xs hover:bg-fs-border disabled:opacity-40">{tr("添加数据")}</button>
              <button type="button" disabled={!canAdd} onClick={() => setEditor({ mode: "calculation" })}
                className="rounded bg-fs-elevated px-2 py-2 text-xs hover:bg-fs-border disabled:opacity-40">{tr("添加运算")}</button>
              {editor ? <button type="button" onClick={() => setEditor(null)} className="ml-auto px-2 text-xs text-fs-muted">{tr("收起")}</button> : null}
            </div>
            {editor ? <AdvancedChartLayerEditor key={`${primarySymbol}:${editor.mode}:${editor.layerId ?? "new"}`}
              primarySymbol={primarySymbol} primaryUnit={primaryUnit} compareMode={compareMode} layers={layers}
              mode={editor.mode} editing={editing} onSave={(source, options) => {
                if (editing) updateLayer(editing.id, { source, ...options });
                else addLayer(source, options);
                setEditor(null);
              }} /> : null}
            {advancedErrors.length ? <p role="status" className="mt-1 text-xs text-amber-500">
              {tr("叠加数据暂时无法加载")} · {advancedErrors.slice(0, 3).join(" / ")}
            </p> : null}
            {layerErrors.length ? <p role="status" className="mt-1 text-xs text-amber-500">{layerErrors.slice(0, 2).join("；")}</p> : null}
            {loadingExtra ? <p role="status" className="mt-1 text-xs text-fs-muted">{tr("加载叠加数据…")}</p> : null}
          </div> : <div className="border-t border-fs-border pt-2">
            <div className="mb-1 flex gap-1 text-[10px]">
              {(
                [
                  ["price", tr("资产")],
                  ["expr", tr("运算")],
                  ["fund", tr("基本面")],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAddMode(k)}
                  className={`rounded px-2 py-0.5 ${
                    addMode === k
                      ? "bg-fs-border text-fs-text"
                      : "text-fs-muted hover:bg-fs-elevated"
                  }`}
                >
                  {tr(label)}
                </button>
              ))}
            </div>

            {addMode === "price" ? (
              <div className="flex gap-1">
                <LayerSymbolInput value={priceSym} onChange={setPriceSym} label={tr("叠加资产")} />
              </div>
            ) : null}

            {addMode === "expr" ? (
              <div className="space-y-1">
                {!useAdvanced ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <LayerSymbolInput value={exprLeft} onChange={setExprLeft} label={tr("运算左侧资产")} />
                    <select
                      value={exprOp}
                      onChange={(e) => setExprOp(e.target.value as "-" | "/")}
                      className="rounded border border-fs-border bg-fs-elevated px-1 py-1 text-[11px]"
                    >
                      <option value="-">−</option>
                      <option value="/">/</option>
                    </select>
                    <LayerSymbolInput value={exprRight} onChange={setExprRight} label={tr("运算右侧资产")} />
                  </div>
                ) : (
                  <input
                    value={exprAdvanced}
                    onChange={(e) => setExprAdvanced(e.target.value)}
                    placeholder="(AAPL / SPY) - (MSFT / SPY)"
                    className="w-full rounded border border-fs-border bg-fs-elevated px-1.5 py-1 font-mono text-[11px]"
                  />
                )}
                <button
                  type="button"
                  className="text-[10px] text-fs-muted underline"
                  onClick={() => setUseAdvanced((v) => !v)}
                >
                  {useAdvanced ? tr("简易模式") : tr("高级表达式")}
                </button>
              </div>
            ) : null}

            {addMode === "fund" ? (
              <div className="flex flex-wrap gap-1">
                <LayerSymbolInput value={fundSym} onChange={setFundSym} label={tr("基本面资产")} />
                <select
                  value={fundMetric}
                  onChange={(e) =>
                    setFundMetric(e.target.value as FundamentalMetric)
                  }
                  className="min-w-0 flex-1 rounded border border-fs-border bg-fs-elevated px-1 py-1 text-[11px]"
                >
                  {FUND_METRICS.map((m) => (
                    <option key={m} value={m}>
                      {tr(FUNDAMENTAL_METRIC_LABEL[m])}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {formError ? (
              <p className="mt-1 text-[10px] text-amber-500">{formError}</p>
            ) : null}
            {layerErrors.length ? (
              <p className="mt-1 text-[10px] text-amber-500">
                {layerErrors.slice(0, 2).join("；")}
              </p>
            ) : null}
            {loadingExtra ? (
              <p className="mt-1 text-[10px] text-fs-muted">{tr("加载叠加数据…")}</p>
            ) : null}

            <button
              type="button"
              onClick={tryAdd}
              disabled={!canAdd || validating}
              className="mt-2 w-full rounded bg-fs-elevated py-1 text-[11px] text-fs-text hover:bg-fs-border disabled:opacity-40"
            >
              {validating ? tr("校验资产…") : tr("添加")}
            </button>
          </div>}
        </div>
      ) : null}
    </div>
  );
}
