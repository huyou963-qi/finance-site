import type { Prisma } from "@prisma/client";
import type { MacroSlotAssignment } from "@/lib/macroPartition";
import type { MacroChartDisplayConfig, MacroSeriesVisualConfigMap } from "@/lib/macroChartOption";
import { DEFAULT_MACRO_CHART_DISPLAY_CONFIG } from "@/lib/macroChartOption";
import type {
  MacroChartTemplate,
  MacroDerivedCalc,
  MacroFrequencyAdjust,
  MacroMissingValueMethod,
  MacroResampleMethod,
  MacroSeriesCalcStep,
  MacroSeriesCalcConfig,
  MacroSeriesCalcOp,
  MacroSeriesCalcConfigMap,
  MacroTemplateFolder,
  MacroTemplateFolderScope,
  MacroUnitAdjust,
} from "@/lib/data/macroPresetTemplates";
import {
  DEFAULT_BUILTIN_TEMPLATE_FOLDERS,
  DEFAULT_BUILTIN_TEMPLATE_FOLDER_IDS,
} from "@/lib/data/macroPresetTemplates";
import { sanitizeSelectedListItems, type MacroSelectedListItem } from "@/lib/macroSelectedList";
import { prisma } from "@/lib/prisma";
import { sanitizeMacroIntroHtml } from "@/lib/data/macroIntroHtml";

export type MacroChartPrefs = {
  version: 2;
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  selectedKeys: string[];
  /** 已选指标列表（含分界线），顺序即展示与提取顺序 */
  selectedListItems?: MacroSelectedListItem[];
  slotAssignment: MacroSlotAssignment;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  displayConfig: MacroChartDisplayConfig;
  seriesCalcConfigMap: MacroSeriesCalcConfigMap;
  derivedCalcs: MacroDerivedCalc[];
  templates?: MacroChartTemplate[];
  /** 仅保存 scope=user 的个人模板文件夹 */
  templateFolders?: MacroTemplateFolder[];
  activeTemplateId?: string | null;
  /** 用户对各模板指标的解读笔记：templateId → indicatorKey → 文本 */
  templateIndicatorNotes?: Record<string, Record<string, string>>;
};

/** 管理员覆盖的系统内置模板配置（按 template id 索引） */
export type BuiltinTemplateOverride = {
  name?: string;
  description?: string;
  /** 模板介绍正文（自由文本） */
  introText?: string;
  introHtml?: string;
  indicatorIntroNotes?: Record<string, string>;
  chartIntroNotes?: Record<string, string>;
  selectedKeys: string[];
  selectedListItems?: MacroSelectedListItem[];
  layoutMode: 1 | 2 | 3 | 4 | 5 | 6;
  slotAssignment: MacroSlotAssignment;
  seriesVisualMap: MacroSeriesVisualConfigMap;
  displayConfig?: MacroChartDisplayConfig;
  seriesCalcConfigMap?: MacroSeriesCalcConfigMap;
  derivedCalcs?: MacroDerivedCalc[];
  updatedAtIso?: string;
};

export type SystemMacroChartPrefsPayload = {
  version: 1;
  builtinTemplateOverrides: Record<string, BuiltinTemplateOverride>;
  /** 管理员创建的自定义系统模板（全员可见） */
  customBuiltinTemplates?: MacroChartTemplate[];
  /** 全局系统模板文件夹（所有用户可见） */
  builtinTemplateFolders?: MacroTemplateFolder[];
  /** 全局系统模板 → 文件夹映射 */
  builtinTemplateFolderIds?: Record<string, string | null>;
  /** 管理员隐藏的内置系统模板 id（代码内置模板无法从代码删除，仅从列表隐藏） */
  hiddenBuiltinTemplateIds?: string[];
};

export const MAX_USER_MACRO_TEMPLATES = 30;
export const MAX_USER_MACRO_FOLDERS = 40;

const SERIES_OPS = new Set<MacroSeriesCalcOp>(["none", "pctChange", "yoy", "diff", "cumsum", "logReturn"]);
const FREQ_OPS = new Set<MacroFrequencyAdjust>(["keep", "month", "quarter", "year"]);
const UNIT_OPS = new Set<MacroUnitAdjust>(["keep", "x0.01", "x100"]);
const RESAMPLE_METHODS = new Set<MacroResampleMethod>(["avg", "start", "end", "sum", "min", "max"]);
const MISSING_METHODS = new Set<MacroMissingValueMethod>(["none", "forward", "backward", "linear"]);
const DERIVED_OPS = new Set<MacroDerivedCalc["op"]>([
  "add",
  "sub",
  "mul",
  "div",
  "ratio",
  "spread",
]);
const FOLDER_SCOPES = new Set<MacroTemplateFolderScope>(["builtin", "user"]);

const INTRO_TEXT_MAX_LEN = 20000;

function sanitizeIntroText(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  const text = input.trim().slice(0, INTRO_TEXT_MAX_LEN);
  return text ? text : undefined;
}

function sanitizeIndicatorIntroNotes(input: unknown, maxKeys = 80): Record<string, string> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    const k = key.trim();
    if (!k) continue;
    const text = String(val ?? "").trim().slice(0, 8000);
    if (text) out[k] = text;
    if (Object.keys(out).length >= maxKeys) break;
  }
  return out;
}

function sanitizeTemplateIndicatorNotes(
  input: unknown,
  maxTemplates = 40,
): Record<string, Record<string, string>> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, Record<string, string>> = {};
  for (const [templateId, row] of Object.entries(input as Record<string, unknown>)) {
    const tid = templateId.trim();
    if (!tid) continue;
    const notes = sanitizeIndicatorIntroNotes(row);
    if (Object.keys(notes).length > 0) out[tid] = notes;
    if (Object.keys(out).length >= maxTemplates) break;
  }
  return out;
}

function sanitizeTemplateFolders(input: unknown): MacroTemplateFolder[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const x = row as Record<string, unknown>;
      const id = String(x.id ?? "").trim();
      const name = String(x.name ?? "").trim();
      const scope = String(x.scope ?? "").trim() as MacroTemplateFolderScope;
      if (!id || !name || !FOLDER_SCOPES.has(scope)) return null;
      return { id, name, scope } as MacroTemplateFolder;
    })
    .filter((x): x is MacroTemplateFolder => Boolean(x))
    .slice(0, MAX_USER_MACRO_FOLDERS);
}

function sanitizeBuiltinTemplateFolderIds(input: unknown): Record<string, string | null> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = k.trim();
    if (!key) continue;
    if (v === null || v === undefined || v === "") {
      out[key] = null;
    } else {
      const id = String(v).trim();
      out[key] = id || null;
    }
  }
  return out;
}

function sanitizeSeriesCalcConfigMap(input: unknown): MacroSeriesCalcConfigMap {
  if (!input || typeof input !== "object") return {};
  const out: MacroSeriesCalcConfigMap = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!k.trim() || !v || typeof v !== "object") continue;
    const row = v as Record<string, unknown>;
    const op = String(row.op ?? "").trim() as MacroSeriesCalcOp;
    const frequency = String(row.frequency ?? "").trim() as MacroFrequencyAdjust;
    const unit = String(row.unit ?? "").trim() as MacroUnitAdjust;
    const resampleMethod = String(row.resampleMethod ?? "").trim() as MacroResampleMethod;
    const scale = Number(row.scale);
    const unitLabel = typeof row.unitLabel === "string" ? row.unitLabel.trim() : "";
    const rollingWindowRaw = Number(row.rollingWindow);
    const rollingWindow = Number.isInteger(rollingWindowRaw)
      ? Math.min(260, Math.max(1, rollingWindowRaw))
      : null;
    const steps = sanitizeSeriesCalcSteps(row.steps);
    const cfg: MacroSeriesCalcConfig = {
      op: SERIES_OPS.has(op) ? op : "none",
      frequency: FREQ_OPS.has(frequency) ? frequency : "keep",
      unit: UNIT_OPS.has(unit) ? unit : "keep",
      resampleMethod: RESAMPLE_METHODS.has(resampleMethod) ? resampleMethod : "end",
      ...(Number.isFinite(scale) ? { scale } : {}),
      ...(unitLabel ? { unitLabel } : {}),
      ...(rollingWindow != null ? { rollingWindow } : {}),
      ...(steps.length > 0 ? { steps } : {}),
    };
    out[k] = cfg;
  }
  return out;
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function sanitizeSeriesCalcSteps(input: unknown): MacroSeriesCalcStep[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((value, index): MacroSeriesCalcStep | null => {
      if (!value || typeof value !== "object") return null;
      const row = value as Record<string, unknown>;
      const id = String(row.id ?? `step-${index}`).trim().slice(0, 80) || `step-${index}`;
      const type = String(row.type ?? "");
      if (type === "resample") {
        const frequency = String(row.frequency ?? "month") as MacroFrequencyAdjust;
        const method = String(row.method ?? "end") as MacroResampleMethod;
        if (frequency === "keep" || !FREQ_OPS.has(frequency)) return null;
        return { id, type, frequency, method: RESAMPLE_METHODS.has(method) ? method : "end" };
      }
      if (type === "transform") {
        const op = String(row.op ?? "diff") as MacroSeriesCalcOp;
        if (op === "none" || !SERIES_OPS.has(op)) return null;
        return { id, type, op };
      }
      if (type === "rollingMean") {
        const window = clampInteger(row.window, 2, 520, 12);
        return { id, type, window, minPeriods: clampInteger(row.minPeriods, 1, window, window) };
      }
      if (type === "zScore") {
        const window = clampInteger(row.window, 2, 520, 24);
        return {
          id,
          type,
          window,
          minPeriods: clampInteger(row.minPeriods, 2, window, Math.max(2, Math.ceil(window * 0.8))),
          sample: row.sample !== false,
        };
      }
      if (type === "rollingQuantile") {
        const window = clampInteger(row.window, 2, 520, 24);
        const rawQuantile = Number(row.quantile);
        const quantile = Number.isFinite(rawQuantile) ? Math.min(1, Math.max(0, rawQuantile)) : 0.5;
        return {
          id,
          type,
          window,
          minPeriods: clampInteger(row.minPeriods, 1, window, Math.max(1, Math.ceil(window * 0.8))),
          quantile,
        };
      }
      if (type === "outlier") {
        const method = row.method === "null" || row.method === "clip" ? row.method : "winsorize";
        const rawLower = Number(row.lower);
        const rawUpper = Number(row.upper);
        const lower = Number.isFinite(rawLower) ? rawLower : method === "clip" ? 0 : 0.05;
        const upper = Number.isFinite(rawUpper) ? rawUpper : method === "clip" ? 100 : 0.95;
        if (lower >= upper) return null;
        return {
          id,
          type,
          method,
          lower: method === "clip" ? lower : Math.min(1, Math.max(0, lower)),
          upper: method === "clip" ? upper : Math.min(1, Math.max(0, upper)),
        };
      }
      if (type === "volatility") {
        const inputOp = String(row.input ?? "pctChange");
        const input = inputOp === "diff" || inputOp === "logReturn" ? inputOp : "pctChange";
        const window = clampInteger(row.window, 2, 520, 12);
        const periodsPerYear = Number(row.periodsPerYear);
        return {
          id,
          type,
          input,
          window,
          minPeriods: clampInteger(row.minPeriods, 2, window, Math.max(2, Math.ceil(window * 0.8))),
          sample: row.sample !== false,
          annualize: row.annualize !== false,
          periodsPerYear: Number.isFinite(periodsPerYear)
            ? Math.min(366, Math.max(1, periodsPerYear))
            : 12,
        };
      }
      if (type === "fill") {
        const method = String(row.method ?? "forward") as MacroMissingValueMethod;
        if (method === "none" || !MISSING_METHODS.has(method)) return null;
        return { id, type, method, maxGap: clampInteger(row.maxGap, 1, 120, 3) };
      }
      if (type === "scale") {
        const factor = Number(row.factor);
        if (!Number.isFinite(factor)) return null;
        const unitLabel = typeof row.unitLabel === "string" ? row.unitLabel.trim().slice(0, 40) : "";
        return { id, type, factor, ...(unitLabel ? { unitLabel } : {}) };
      }
      return null;
    })
    .filter((step): step is MacroSeriesCalcStep => Boolean(step))
    .slice(0, 12);
}

function sanitizeDerivedCalcs(input: unknown): MacroDerivedCalc[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((row): MacroDerivedCalc | null => {
      if (!row || typeof row !== "object") return null;
      const x = row as Record<string, unknown>;
      const id = String(x.id ?? "").trim();
      const leftKey = String(x.leftKey ?? "").trim();
      const rightKey = String(x.rightKey ?? "").trim();
      const op = String(x.op ?? "").trim() as MacroDerivedCalc["op"];
      const name = String(x.name ?? "").trim().slice(0, 160);
      if (!id || !leftKey || !rightKey || !name || !DERIVED_OPS.has(op)) return null;
      const leftScale = Number(x.leftScale);
      const rightScale = Number(x.rightScale);
      const scale = Number(x.scale);
      let single: MacroDerivedCalc["single"];
      if (x.single && typeof x.single === "object") {
        const raw = x.single as Record<string, unknown>;
        const inputKey = String(raw.inputKey ?? "").trim();
        const steps = sanitizeSeriesCalcSteps(raw.steps);
        if (inputKey && steps.length > 0) single = { inputKey, steps };
      }
      let advanced: MacroDerivedCalc["advanced"];
      if (x.advanced && typeof x.advanced === "object") {
        const raw = x.advanced as Record<string, unknown>;
        const kind = raw.kind === "correlation" || raw.kind === "regression" ? raw.kind : "formula";
        const alignmentRaw = raw.alignment && typeof raw.alignment === "object"
          ? (raw.alignment as Record<string, unknown>)
          : {};
        const frequency = String(alignmentRaw.frequency ?? "keep") as MacroFrequencyAdjust;
        const join = alignmentRaw.join === "union" || alignmentRaw.join === "left" ? alignmentRaw.join : "inner";
        const inputs = Array.isArray(raw.inputs)
          ? raw.inputs
              .map((item, index) => {
                if (!item || typeof item !== "object") return null;
                const inputRow = item as Record<string, unknown>;
                const key = String(inputRow.key ?? "").trim();
                const alias = String(inputRow.alias ?? String.fromCharCode(65 + index)).trim().toUpperCase();
                const resampleMethod = String(inputRow.resampleMethod ?? "end") as MacroResampleMethod;
                const fillMethod = String(inputRow.fillMethod ?? "none") as MacroMissingValueMethod;
                if (!key || !/^[A-Z][A-Z0-9_]{0,15}$/.test(alias)) return null;
                return {
                  key,
                  alias,
                  resampleMethod: RESAMPLE_METHODS.has(resampleMethod) ? resampleMethod : "end",
                  fillMethod: MISSING_METHODS.has(fillMethod) ? fillMethod : "none",
                  maxGap: clampInteger(inputRow.maxGap, 1, 120, 3),
                };
              })
              .filter((item): item is NonNullable<typeof item> => Boolean(item))
              .slice(0, 8)
          : [];
        if (inputs.length >= 2) {
          const formula = typeof raw.formula === "string" ? raw.formula.trim().slice(0, 500) : undefined;
          const correlationRaw = raw.correlation && typeof raw.correlation === "object"
            ? (raw.correlation as Record<string, unknown>)
            : {};
          const window = clampInteger(correlationRaw.window, 2, 520, 24);
          advanced = {
            version: 2,
            kind,
            inputs,
            alignment: {
              frequency: FREQ_OPS.has(frequency) ? frequency : "keep",
              join,
            },
            ...(formula ? { formula } : {}),
            ...(kind === "correlation"
              ? {
                  correlation: {
                    metric:
                      correlationRaw.metric === "covariance" || correlationRaw.metric === "beta"
                        ? correlationRaw.metric
                        : "correlation",
                    method: correlationRaw.method === "spearman" ? "spearman" : "pearson",
                    input:
                      correlationRaw.input === "diff" ||
                      correlationRaw.input === "pctChange" ||
                      correlationRaw.input === "logReturn" ||
                      correlationRaw.input === "yoy"
                        ? correlationRaw.input
                        : "level",
                    window,
                    minPeriods: clampInteger(correlationRaw.minPeriods, 2, window, Math.max(2, Math.ceil(window * 0.8))),
                    lag: clampInteger(correlationRaw.lag, -120, 120, 0),
                    sample: correlationRaw.sample !== false,
                  },
                }
              : {}),
            ...(kind === "regression"
              ? (() => {
                  const regressionRaw = raw.regression && typeof raw.regression === "object"
                    ? (raw.regression as Record<string, unknown>)
                    : {};
                  const regressionWindow = clampInteger(regressionRaw.window, 3, 520, 36);
                  const output = regressionRaw.output === "intercept" ||
                    regressionRaw.output === "rSquared" ||
                    regressionRaw.output === "fitted" ||
                    regressionRaw.output === "residual"
                    ? regressionRaw.output
                    : "coefficient";
                  const input = regressionRaw.input === "diff" ||
                    regressionRaw.input === "pctChange" ||
                    regressionRaw.input === "logReturn" ||
                    regressionRaw.input === "yoy"
                    ? regressionRaw.input
                    : "level";
                  return {
                    regression: {
                      output,
                      input,
                      window: regressionWindow,
                      minPeriods: clampInteger(regressionRaw.minPeriods, 3, regressionWindow, Math.max(3, Math.ceil(regressionWindow * 0.8))),
                      lag: clampInteger(regressionRaw.lag, -120, 120, 0),
                      includeIntercept: regressionRaw.includeIntercept !== false,
                    },
                  };
                })()
              : {}),
          };
        }
      }
      return {
        id,
        leftKey,
        rightKey,
        op,
        name,
        ...(Number.isFinite(leftScale) ? { leftScale } : {}),
        ...(Number.isFinite(rightScale) ? { rightScale } : {}),
        ...(Number.isFinite(scale) ? { scale } : {}),
        ...(x.postOp === "yoy" ? { postOp: "yoy" as const } : {}),
        ...(x.hidden === true ? { hidden: true } : {}),
        ...(x.disabled === true ? { disabled: true } : {}),
        ...(typeof x.unitLabel === "string" && x.unitLabel.trim()
          ? { unitLabel: x.unitLabel.trim().slice(0, 40) }
          : {}),
        ...(single ? { single } : advanced ? { advanced } : {}),
      };
    })
    .filter((value): value is MacroDerivedCalc => Boolean(value))
    .slice(0, 60);
}

function sanitizeMacroChartTemplates(input: unknown, max = MAX_USER_MACRO_TEMPLATES): MacroChartTemplate[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const t = row as Record<string, unknown>;
      const id = String(t.id ?? "").trim();
      const name = String(t.name ?? "").trim();
      if (!id || !name) return null;
      const lm = Number(t.layoutMode);
      const layoutMode =
        lm === 1 || lm === 2 || lm === 3 || lm === 4 || lm === 5 || lm === 6 ? lm : 1;
      const selectedKeys = Array.isArray(t.selectedKeys)
        ? t.selectedKeys.map((x) => String(x).trim()).filter(Boolean)
        : [];
      const selectedListItems = sanitizeSelectedListItems(t.selectedListItems);
      const slotAssignment =
        t.slotAssignment && typeof t.slotAssignment === "object"
          ? (t.slotAssignment as MacroSlotAssignment)
          : {};
      const seriesVisualMap =
        t.seriesVisualMap && typeof t.seriesVisualMap === "object"
          ? (t.seriesVisualMap as MacroSeriesVisualConfigMap)
          : {};
      const displayConfig = {
        ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
        ...(t.displayConfig && typeof t.displayConfig === "object"
          ? (t.displayConfig as Partial<MacroChartDisplayConfig>)
          : {}),
      };
      const seriesCalcConfigMap = sanitizeSeriesCalcConfigMap(t.seriesCalcConfigMap);
      const derivedCalcs = sanitizeDerivedCalcs(t.derivedCalcs);
      const createdAtIso = String(t.createdAtIso ?? "").trim() || new Date().toISOString();
      const description =
        typeof t.description === "string" && t.description.trim()
          ? t.description.trim()
          : undefined;
      const builtIn = t.builtIn === true;
      const folderIdRaw = t.folderId;
      const folderId =
        folderIdRaw === null || folderIdRaw === undefined || folderIdRaw === ""
          ? undefined
          : String(folderIdRaw).trim() || undefined;
      const indicatorIntroNotes = sanitizeIndicatorIntroNotes(t.indicatorIntroNotes);
      const chartIntroNotes = sanitizeIndicatorIntroNotes(t.chartIntroNotes, 12);
      return {
        id,
        name,
        description,
        introText: sanitizeIntroText(t.introText),
        introHtml: sanitizeMacroIntroHtml(t.introHtml),
        indicatorIntroNotes:
          Object.keys(indicatorIntroNotes).length > 0 ? indicatorIntroNotes : undefined,
        chartIntroNotes:
          Object.keys(chartIntroNotes).length > 0 ? chartIntroNotes : undefined,
        selectedKeys,
        selectedListItems:
          selectedListItems.length > 0 ? selectedListItems : undefined,
        layoutMode,
        slotAssignment,
        seriesVisualMap,
        displayConfig,
        seriesCalcConfigMap,
        derivedCalcs,
        createdAtIso,
        builtIn: builtIn || undefined,
        folderId,
      } as MacroChartTemplate;
    })
    .filter((x): x is MacroChartTemplate => Boolean(x))
    .slice(0, max);
}

export function sanitizeMacroChartPrefs(input: unknown): MacroChartPrefs | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  const lm = Number(o.layoutMode);
  const layoutMode = lm === 1 || lm === 2 || lm === 3 || lm === 4 || lm === 5 || lm === 6 ? lm : 1;
  const selectedKeys = Array.isArray(o.selectedKeys)
    ? o.selectedKeys.map((x) => String(x).trim()).filter(Boolean)
    : [];
  const selectedListItems = sanitizeSelectedListItems(o.selectedListItems);
  const slotAssignment =
    o.slotAssignment && typeof o.slotAssignment === "object"
      ? (o.slotAssignment as MacroSlotAssignment)
      : {};
  const seriesVisualMap =
    o.seriesVisualMap && typeof o.seriesVisualMap === "object"
      ? (o.seriesVisualMap as MacroSeriesVisualConfigMap)
      : {};
  const displayConfig = {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    ...(o.displayConfig && typeof o.displayConfig === "object"
      ? (o.displayConfig as Partial<MacroChartDisplayConfig>)
      : {}),
  };
  const seriesCalcConfigMap = sanitizeSeriesCalcConfigMap(o.seriesCalcConfigMap);
  const derivedCalcs = sanitizeDerivedCalcs(o.derivedCalcs);
  const templates = sanitizeMacroChartTemplates(o.templates);
  const activeTemplateId =
    typeof o.activeTemplateId === "string" && o.activeTemplateId.trim()
      ? o.activeTemplateId.trim()
      : null;
  const templateFolders = sanitizeTemplateFolders(o.templateFolders).filter(
    (f) => f.scope === "user",
  );
  const templateIndicatorNotes = sanitizeTemplateIndicatorNotes(o.templateIndicatorNotes);
  return {
    version: 2,
    layoutMode,
    selectedKeys,
    selectedListItems: selectedListItems.length > 0 ? selectedListItems : undefined,
    slotAssignment,
    seriesVisualMap,
    displayConfig,
    seriesCalcConfigMap,
    derivedCalcs,
    templates,
    templateFolders,
    activeTemplateId,
    templateIndicatorNotes:
      Object.keys(templateIndicatorNotes).length > 0 ? templateIndicatorNotes : undefined,
  };
}

function sanitizeBuiltinTemplateOverride(input: unknown): BuiltinTemplateOverride | null {
  if (!input || typeof input !== "object") return null;
  const o = input as Record<string, unknown>;
  const lm = Number(o.layoutMode);
  const layoutMode = lm === 1 || lm === 2 || lm === 3 || lm === 4 || lm === 5 || lm === 6 ? lm : 1;
  const selectedKeys = Array.isArray(o.selectedKeys)
    ? o.selectedKeys.map((x) => String(x).trim()).filter(Boolean)
    : [];
  // 零指标只允许特殊视图（如 CPI 分项环比矩阵：displayConfig.slotModes 里带 cpiMomMatrix，本就不选指标）
  const rawDisplay = o.displayConfig && typeof o.displayConfig === "object" ? (o.displayConfig as Record<string, unknown>) : null;
  const slotModes = rawDisplay?.slotModes;
  const hasSpecialSlot = Boolean(slotModes) && typeof slotModes === "object" && Object.keys(slotModes as object).length > 0;
  if (selectedKeys.length === 0 && !hasSpecialSlot) return null;
  const selectedListItems = sanitizeSelectedListItems(o.selectedListItems);
  const slotAssignment =
    o.slotAssignment && typeof o.slotAssignment === "object"
      ? (o.slotAssignment as MacroSlotAssignment)
      : {};
  const seriesVisualMap =
    o.seriesVisualMap && typeof o.seriesVisualMap === "object"
      ? (o.seriesVisualMap as MacroSeriesVisualConfigMap)
      : {};
  const displayConfig =
    o.displayConfig && typeof o.displayConfig === "object"
      ? {
          ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
          ...(o.displayConfig as Partial<MacroChartDisplayConfig>),
        }
      : undefined;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : undefined;
  const description =
    typeof o.description === "string" && o.description.trim() ? o.description.trim() : undefined;
  const updatedAtIso =
    typeof o.updatedAtIso === "string" && o.updatedAtIso.trim()
      ? o.updatedAtIso.trim()
      : undefined;
  const indicatorIntroNotes = sanitizeIndicatorIntroNotes(o.indicatorIntroNotes);
  const chartIntroNotes = sanitizeIndicatorIntroNotes(o.chartIntroNotes, 12);
  return {
    name,
    description,
    introText: sanitizeIntroText(o.introText),
    introHtml: sanitizeMacroIntroHtml(o.introHtml),
    indicatorIntroNotes:
      Object.keys(indicatorIntroNotes).length > 0 ? indicatorIntroNotes : undefined,
    chartIntroNotes:
      Object.keys(chartIntroNotes).length > 0 ? chartIntroNotes : undefined,
    selectedKeys,
    selectedListItems: selectedListItems.length > 0 ? selectedListItems : undefined,
    layoutMode,
    slotAssignment,
    seriesVisualMap,
    displayConfig,
    seriesCalcConfigMap: sanitizeSeriesCalcConfigMap(o.seriesCalcConfigMap),
    derivedCalcs: o.derivedCalcs === undefined ? undefined : sanitizeDerivedCalcs(o.derivedCalcs),
    updatedAtIso,
  };
}

function sanitizeSystemMacroChartPrefs(input: unknown): SystemMacroChartPrefsPayload {
  const out: Record<string, BuiltinTemplateOverride> = {};
  if (!input || typeof input !== "object") {
    return {
      version: 1,
      builtinTemplateOverrides: out,
      customBuiltinTemplates: [],
      builtinTemplateFolders: [],
      builtinTemplateFolderIds: {},
      hiddenBuiltinTemplateIds: [],
    };
  }
  const o = input as Record<string, unknown>;
  const raw =
    o.builtinTemplateOverrides && typeof o.builtinTemplateOverrides === "object"
      ? (o.builtinTemplateOverrides as Record<string, unknown>)
      : {};
  for (const [id, row] of Object.entries(raw)) {
    const key = id.trim();
    if (!key) continue;
    const parsed = sanitizeBuiltinTemplateOverride(row);
    if (parsed) out[key] = parsed;
  }
  const customBuiltinTemplates = sanitizeMacroChartTemplates(o.customBuiltinTemplates)
    .filter((t) => t.id.startsWith("builtin-custom-"))
    .map((t) => ({ ...t, builtIn: true as const }));
  const builtinTemplateFolders = sanitizeTemplateFolders(o.builtinTemplateFolders).filter(
    (f) => f.scope === "builtin",
  );
  const builtinTemplateFolderIds = sanitizeBuiltinTemplateFolderIds(o.builtinTemplateFolderIds);
  const hiddenBuiltinTemplateIds = Array.isArray(o.hiddenBuiltinTemplateIds)
    ? [...new Set(o.hiddenBuiltinTemplateIds.map((x) => String(x).trim()).filter(Boolean))]
    : [];
  return {
    version: 1,
    builtinTemplateOverrides: out,
    customBuiltinTemplates,
    builtinTemplateFolders,
    builtinTemplateFolderIds,
    hiddenBuiltinTemplateIds,
  };
}

export function mergeBuiltinTemplateOverride(
  base: MacroChartTemplate,
  override: BuiltinTemplateOverride | undefined,
): MacroChartTemplate {
  if (!override) return base;
  return {
    ...base,
    name: override.name?.trim() || base.name,
    description: override.description ?? base.description,
    introText: override.introText ?? base.introText,
    introHtml: override.introHtml ?? base.introHtml,
    indicatorIntroNotes: override.indicatorIntroNotes ?? base.indicatorIntroNotes,
    chartIntroNotes: override.chartIntroNotes ?? base.chartIntroNotes,
    selectedKeys: [...override.selectedKeys],
    selectedListItems: override.selectedListItems,
    layoutMode: override.layoutMode,
    slotAssignment: { ...override.slotAssignment },
    seriesVisualMap: { ...override.seriesVisualMap },
    displayConfig: override.displayConfig ?? base.displayConfig,
    seriesCalcConfigMap: override.seriesCalcConfigMap ?? base.seriesCalcConfigMap,
    derivedCalcs: override.derivedCalcs ?? base.derivedCalcs,
    builtIn: true,
  };
}

export async function loadMacroChartPrefsForUser(
  userId: string,
): Promise<MacroChartPrefs | null> {
  const row = await prisma.userMacroChartPrefs.findUnique({
    where: { userId },
  });
  if (!row) return null;
  return sanitizeMacroChartPrefs(row.prefs as unknown);
}

export async function saveMacroChartPrefsForUser(
  userId: string,
  input: unknown,
): Promise<MacroChartPrefs> {
  const prefs = sanitizeMacroChartPrefs(input);
  if (!prefs) throw new Error("图形配置格式不合法");
  const json = prefs as unknown as Prisma.InputJsonValue;
  await prisma.userMacroChartPrefs.upsert({
    where: { userId },
    create: { userId, prefs: json },
    update: { prefs: json },
  });
  return prefs;
}

function mergeDefaultBuiltinTemplateFolders(
  prefs: SystemMacroChartPrefsPayload,
): SystemMacroChartPrefsPayload {
  const existingFolders = prefs.builtinTemplateFolders ?? [];
  const existingIds = new Set(existingFolders.map((f) => f.id));
  const folders = [...existingFolders];
  for (const def of DEFAULT_BUILTIN_TEMPLATE_FOLDERS) {
    if (!existingIds.has(def.id)) folders.push(def);
  }
  const folderIds = { ...DEFAULT_BUILTIN_TEMPLATE_FOLDER_IDS, ...(prefs.builtinTemplateFolderIds ?? {}) };
  return { ...prefs, builtinTemplateFolders: folders, builtinTemplateFolderIds: folderIds };
}

export async function loadSystemMacroChartPrefs(): Promise<SystemMacroChartPrefsPayload> {
  const row = await prisma.systemMacroChartPrefs.findUnique({ where: { id: "default" } });
  if (!row) {
    return mergeDefaultBuiltinTemplateFolders({
      version: 1,
      builtinTemplateOverrides: {},
      customBuiltinTemplates: [],
      builtinTemplateFolders: [],
      builtinTemplateFolderIds: {},
      hiddenBuiltinTemplateIds: [],
    });
  }
  return mergeDefaultBuiltinTemplateFolders(sanitizeSystemMacroChartPrefs(row.prefs as unknown));
}

export async function saveSystemMacroChartPrefs(
  patch: Partial<SystemMacroChartPrefsPayload>,
): Promise<SystemMacroChartPrefsPayload> {
  const current = await loadSystemMacroChartPrefs();
  const merged = sanitizeSystemMacroChartPrefs({
    version: 1,
    builtinTemplateOverrides:
      patch.builtinTemplateOverrides ?? current.builtinTemplateOverrides,
    customBuiltinTemplates:
      patch.customBuiltinTemplates ?? current.customBuiltinTemplates,
    builtinTemplateFolders: patch.builtinTemplateFolders ?? current.builtinTemplateFolders,
    builtinTemplateFolderIds:
      patch.builtinTemplateFolderIds ?? current.builtinTemplateFolderIds,
    hiddenBuiltinTemplateIds:
      patch.hiddenBuiltinTemplateIds ?? current.hiddenBuiltinTemplateIds,
  });
  const json = merged as unknown as Prisma.InputJsonValue;
  await prisma.systemMacroChartPrefs.upsert({
    where: { id: "default" },
    create: { id: "default", prefs: json },
    update: { prefs: json },
  });
  return mergeDefaultBuiltinTemplateFolders(merged);
}

export async function loadBuiltinTemplateOverrides(): Promise<
  Record<string, BuiltinTemplateOverride>
> {
  const parsed = await loadSystemMacroChartPrefs();
  return parsed.builtinTemplateOverrides;
}

export async function saveBuiltinTemplateOverrides(
  input: unknown,
): Promise<Record<string, BuiltinTemplateOverride>> {
  if (input && typeof input === "object" && "builtinTemplateOverrides" in input) {
    const merged = await saveSystemMacroChartPrefs(input as Partial<SystemMacroChartPrefsPayload>);
    return merged.builtinTemplateOverrides;
  }
  const overrides: Record<string, BuiltinTemplateOverride> = {};
  if (input && typeof input === "object") {
    for (const [id, row] of Object.entries(input as Record<string, unknown>)) {
      const key = id.trim();
      if (!key) continue;
      const parsed = sanitizeBuiltinTemplateOverride(row);
      if (parsed) overrides[key] = parsed;
    }
  }
  const merged = await saveSystemMacroChartPrefs({ builtinTemplateOverrides: overrides });
  return merged.builtinTemplateOverrides;
}
