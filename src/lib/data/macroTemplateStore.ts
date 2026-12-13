import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { MarketError } from "@/lib/market/schema";
import { MACRO_MAX_SERIES } from "@/lib/data/macroCatalog";
import {
  MAX_USER_MACRO_FOLDERS,
  MAX_USER_MACRO_TEMPLATES,
  sanitizeMacroChartPrefs,
  type MacroChartPrefs,
} from "@/lib/data/macroChartPrefs";
import {
  DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
  type MacroChartDisplayConfig,
  type MacroSeriesChartType,
  type MacroSeriesVisualConfig,
  type MacroSeriesVisualConfigMap,
} from "@/lib/macroChartOption";
import type {
  MacroChartTemplate,
  MacroDerivedCalc,
  MacroDerivedCalcOp,
  MacroFrequencyAdjust,
  MacroResampleMethod,
  MacroSeriesCalcConfig,
  MacroSeriesCalcConfigMap,
  MacroSeriesCalcOp,
  MacroTemplateFolder,
  MacroUnitAdjust,
} from "@/lib/data/macroPresetTemplates";
import { createMacroTemplateFolder } from "@/lib/macroTemplateFolders";
import type { MacroSlotAssignment } from "@/lib/macroPartition";
import { TemplateStoreError } from "@/lib/equity/stockData/templateStore";

export const MAX_MACRO_TEMPLATE_NAME = 60;
export const MAX_MACRO_TEMPLATE_CHARTS = 6;
export const MAX_MACRO_TEMPLATE_SERIES = MACRO_MAX_SERIES;
export const MAX_MACRO_TEMPLATE_DERIVED = 20;
export const MAX_MACRO_FOLDER_NAME = 40;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MACRO_CHART_TYPES = [
  "line",
  "bar",
  "area",
  "stackArea",
  "stackBar",
  "stepLine",
  "scatter",
  "dashedLine",
] as const satisfies readonly MacroSeriesChartType[];
const MACRO_CALC_OPS = ["none", "pctChange", "yoy", "diff", "cumsum", "logReturn"] as const satisfies readonly MacroSeriesCalcOp[];
const MACRO_FREQ_ADJUSTS = ["keep", "month", "quarter", "year"] as const satisfies readonly MacroFrequencyAdjust[];
const MACRO_RESAMPLE_METHODS = ["avg", "start", "end", "sum", "min", "max"] as const satisfies readonly MacroResampleMethod[];
const MACRO_UNIT_ADJUSTS = ["keep", "x0.01", "x100"] as const satisfies readonly MacroUnitAdjust[];
const MACRO_DERIVED_OPS = ["add", "sub", "mul", "div", "ratio", "spread"] as const satisfies readonly MacroDerivedCalcOp[];

const macroIndicatorIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_.:=-]+$/, "宏观指标 ID 格式无效");

export const macroSeriesTransformSchema = z
  .object({
    op: z.enum(MACRO_CALC_OPS).default("none").describe("单指标变换：none（原值）、yoy（同比%）、pctChange（环比%）、diff（差分）、cumsum（累计）、logReturn（对数变化%）。"),
    frequency: z.enum(MACRO_FREQ_ADJUSTS).default("keep").describe("降频重采样目标频率：keep/month/quarter/year。"),
    resampleMethod: z.enum(MACRO_RESAMPLE_METHODS).default("end").describe("重采样聚合方式：end/avg/start/sum/min/max。"),
    unit: z.enum(MACRO_UNIT_ADJUSTS).default("keep").describe("单位倍率调整：keep/x0.01/x100。"),
    scale: z.number().finite().positive().optional().describe("自定义显示缩放倍率。"),
    unitLabel: z.string().trim().min(1).max(40).optional().describe("缩放后的自定义单位标签。"),
    rollingWindow: z.number().int().min(1).max(260).optional().describe("向后移动平均窗口期数（1–260）。"),
  })
  .strict();

export const macroTemplateSeriesSchema = z
  .object({
    indicatorId: macroIndicatorIdSchema.describe("宏观指标 ID（来自 search_market_indicators 的 indicatorId 或 catalogKey，如 UUID、fred:MORTGAGE30US、mds:nahb_us_hmi_sa）。"),
    axis: z.enum(["left", "right"]).default("left").describe("Y 轴位置：left（左轴，默认）或 right（右轴）。"),
    chartType: z.enum(MACRO_CHART_TYPES).default("line").describe("序列图型：line（默认）、bar、area、stackArea、stackBar、stepLine、scatter、dashedLine。"),
    color: z.string().trim().regex(HEX_COLOR_RE).optional().describe("可选十六进制颜色，如 #5470c6。"),
    inverse: z.boolean().optional().describe("是否在显示时取相反数（不修改源数据）。"),
    transform: macroSeriesTransformSchema.optional().describe("可选单指标变换与重采样配置。"),
  })
  .strict();

export const macroTemplateChartSchema = z
  .object({
    title: z.string().trim().min(1).max(80).describe("图表分组标题。"),
    chartIntro: z.string().trim().min(1).max(2000).optional().describe("可选单图分析说明。"),
    series: z
      .array(macroTemplateSeriesSchema)
      .min(1, "每个图表分组至少包含 1 条指标序列")
      .max(MAX_MACRO_TEMPLATE_SERIES, `单图表最多包含 ${MAX_MACRO_TEMPLATE_SERIES} 条指标序列`)
      .describe("该图表包含的指标序列配置列表。"),
  })
  .strict();

export const macroTemplateDerivedSeriesSchema = z
  .object({
    id: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,48}$/).optional().describe("可选派生序列标识（省略时按顺序生成）。"),
    name: z.string().trim().min(1).max(160).describe("派生指标展示名称。"),
    op: z.enum(MACRO_DERIVED_OPS).describe("跨指标二元运算：spread（利差/差值）、ratio（比值）、sub、add、mul、div。"),
    leftIndicatorId: macroIndicatorIdSchema.describe("左输入宏观指标 ID。"),
    rightIndicatorId: macroIndicatorIdSchema.describe("右输入宏观指标 ID。"),
    chartIndex: z.number().int().min(0).max(MAX_MACRO_TEMPLATE_CHARTS - 1).describe("放入第几个图表分组（从 0 开始计数）。"),
    axis: z.enum(["left", "right"]).default("left"),
    chartType: z.enum(MACRO_CHART_TYPES).default("line"),
    color: z.string().trim().regex(HEX_COLOR_RE).optional(),
    inverse: z.boolean().optional(),
    leftScale: z.number().finite().optional(),
    rightScale: z.number().finite().optional(),
    scale: z.number().finite().optional(),
    postOp: z.enum(["yoy"]).optional().describe("可选对二元结果再做同比%。"),
    unitLabel: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

export const saveMacroTemplateInputSchema = z
  .object({
    name: z.string().trim().min(1, "模板名称不能为空").max(MAX_MACRO_TEMPLATE_NAME, `模板名称不能超过 ${MAX_MACRO_TEMPLATE_NAME} 个字符`).describe("模板名称（1–60 字符）。"),
    description: z.string().trim().min(1).max(1500).optional().describe("可选模板简介。"),
    folderId: z.string().trim().min(1).max(128).nullable().optional().describe("可选归属的个人文件夹 ID（必须属于当前用户）。"),
    folderName: z.string().trim().min(1).max(MAX_MACRO_FOLDER_NAME, `文件夹名称不能超过 ${MAX_MACRO_FOLDER_NAME} 个字符`).optional().describe("可选个人文件夹名称（存在则复用，不存在则自动创建；不可与 folderId 同时传入）。"),
    charts: z
      .array(macroTemplateChartSchema)
      .min(1, "至少需要 1 个图表分组")
      .max(MAX_MACRO_TEMPLATE_CHARTS, `单模板最多支持 ${MAX_MACRO_TEMPLATE_CHARTS} 个图表分组`)
      .describe(`图表分组列表（1–${MAX_MACRO_TEMPLATE_CHARTS} 个图表，与 /macro 布局一致；所有图表指标序列总数上限 ${MAX_MACRO_TEMPLATE_SERIES}）。`),
    derivedSeries: z
      .array(macroTemplateDerivedSeriesSchema)
      .max(MAX_MACRO_TEMPLATE_DERIVED, `单模板最多支持 ${MAX_MACRO_TEMPLATE_DERIVED} 条派生计算序列`)
      .optional()
      .describe("可选跨指标派生计算序列（如利差、比值）。"),
  })
  .strict();

export type SaveMacroTemplateInput = z.output<typeof saveMacroTemplateInputSchema>;

type ResolvedInstrument = {
  id: string;
  catalogKey: string;
};

type MacroTemplateSaveResult = {
  created: boolean;
  template: MacroChartTemplate;
  updatedAt: string;
};

function isNoopTransform(cfg: MacroSeriesCalcConfig | undefined): boolean {
  if (!cfg) return true;
  return (
    cfg.op === "none" &&
    cfg.frequency === "keep" &&
    cfg.unit === "keep" &&
    cfg.resampleMethod === "end" &&
    cfg.scale === undefined &&
    !cfg.unitLabel &&
    cfg.rollingWindow === undefined &&
    (!cfg.steps || cfg.steps.length === 0)
  );
}

function normalizeCalcConfig(
  input: z.output<typeof macroSeriesTransformSchema> | undefined,
): MacroSeriesCalcConfig | undefined {
  if (!input) return undefined;
  const cfg: MacroSeriesCalcConfig = {
    op: input.op,
    frequency: input.frequency,
    unit: input.unit,
    resampleMethod: input.resampleMethod,
    ...(input.scale !== undefined ? { scale: input.scale } : {}),
    ...(input.unitLabel ? { unitLabel: input.unitLabel } : {}),
    ...(input.rollingWindow !== undefined ? { rollingWindow: input.rollingWindow } : {}),
  };
  return isNoopTransform(cfg) ? undefined : cfg;
}

function normalizeVisualConfig(input: {
  axis?: "left" | "right";
  chartType?: MacroSeriesChartType;
  color?: string;
  inverse?: boolean;
}): MacroSeriesVisualConfig {
  const cfg: MacroSeriesVisualConfig = {
    axis: input.axis ?? "left",
    chartType: input.chartType ?? "line",
  };
  if (input.color) cfg.color = input.color.toLowerCase();
  if (input.inverse === true) cfg.inverse = true;
  return cfg;
}

function allocateSeriesKey(
  usedKeys: Set<string>,
  baseKey: string,
  slot: number,
  transformOp?: MacroSeriesCalcOp,
): string {
  if (!usedKeys.has(baseKey)) {
    usedKeys.add(baseKey);
    return baseKey;
  }
  const preferredSuffix =
    transformOp === "yoy"
      ? "yoy"
      : transformOp === "pctChange"
        ? "mom"
        : baseKey.startsWith("fred:")
          ? "level"
          : `c${slot + 1}`;
  const candidate = `${baseKey}::${preferredSuffix}`;
  if (!usedKeys.has(candidate)) {
    usedKeys.add(candidate);
    return candidate;
  }
  let seq = 2;
  while (true) {
    const indexed = `${baseKey}::c${slot + 1}_${seq}`;
    if (!usedKeys.has(indexed)) {
      usedKeys.add(indexed);
      return indexed;
    }
    seq += 1;
  }
}

export async function resolveMacroTemplateIndicators(
  rawIds: readonly string[],
): Promise<Map<string, ResolvedInstrument>> {
  const uniqueIds = [...new Set(rawIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return new Map();

  const uuids: string[] = [];
  const fredIds: string[] = [];
  const codes: string[] = [];

  for (const raw of uniqueIds) {
    if (UUID_RE.test(raw)) {
      uuids.push(raw);
    } else if (raw.startsWith("fred:")) {
      const fredId = raw.slice(5).trim();
      if (fredId) fredIds.push(fredId);
    } else if (raw.startsWith("mds:")) {
      const code = raw.slice(4).trim();
      if (code) codes.push(code);
    } else {
      codes.push(raw);
    }
  }

  const conditions: Prisma.InstrumentWhereInput[] = [];
  if (uuids.length > 0) conditions.push({ id: { in: uuids } });
  if (fredIds.length > 0) conditions.push({ fredSeriesId: { in: fredIds } });
  if (codes.length > 0) conditions.push({ code: { in: codes } });

  const rows =
    conditions.length > 0
      ? await prisma.instrument.findMany({
          where: { kind: "MACRO_SERIES", OR: conditions },
          select: { id: true, code: true, fredSeriesId: true },
        })
      : [];

  const byId = new Map<string, ResolvedInstrument>();
  const byFred = new Map<string, ResolvedInstrument>();
  const byCode = new Map<string, ResolvedInstrument>();

  for (const row of rows) {
    const resolved: ResolvedInstrument = {
      id: row.id,
      catalogKey: row.fredSeriesId ? `fred:${row.fredSeriesId}` : `mds:${row.code}`,
    };
    byId.set(row.id.toLowerCase(), resolved);
    byCode.set(row.code, resolved);
    if (row.fredSeriesId) byFred.set(row.fredSeriesId, resolved);
  }

  const resolvedMap = new Map<string, ResolvedInstrument>();
  const invalidIds: string[] = [];

  for (const raw of uniqueIds) {
    let matched: ResolvedInstrument | undefined;
    if (UUID_RE.test(raw)) {
      matched = byId.get(raw.toLowerCase());
    } else if (raw.startsWith("fred:")) {
      matched = byFred.get(raw.slice(5).trim());
    } else if (raw.startsWith("mds:")) {
      matched = byCode.get(raw.slice(4).trim());
    } else {
      matched = byCode.get(raw);
    }

    if (!matched) {
      invalidIds.push(raw);
    } else {
      resolvedMap.set(raw, matched);
    }
  }

  if (invalidIds.length > 0) {
    throw new MarketError(
      "INVALID_INPUT",
      `存在无效的宏观指标 ID：${invalidIds.join("、")}；请先调用 search_market_indicators 核实`,
    );
  }

  return resolvedMap;
}

export function validateMacroTemplateStructure(input: SaveMacroTemplateInput): void {
  if (input.folderId !== undefined && input.folderId !== null && input.folderName !== undefined) {
    throw new MarketError("INVALID_INPUT", "folderId 与 folderName 不能同时指定");
  }

  const totalChartSeries = input.charts.reduce((sum, chart) => sum + chart.series.length, 0);
  if (totalChartSeries > MAX_MACRO_TEMPLATE_SERIES) {
    throw new MarketError(
      "INVALID_INPUT",
      `单模板最多包含 ${MAX_MACRO_TEMPLATE_SERIES} 条指标序列（当前 ${totalChartSeries} 条）`,
    );
  }

  if (input.derivedSeries?.length) {
    const seenIds = new Set<string>();
    for (let i = 0; i < input.derivedSeries.length; i += 1) {
      const item = input.derivedSeries[i]!;
      if (item.chartIndex >= input.charts.length) {
        throw new MarketError(
          "INVALID_INPUT",
          `派生序列「${item.name}」的 chartIndex (${item.chartIndex}) 超出当前图表数量 (${input.charts.length})`,
        );
      }
      const derivedId = item.id ?? `d${i + 1}`;
      if (seenIds.has(derivedId)) {
        throw new MarketError("INVALID_INPUT", `派生序列 ID 重复：${derivedId}`);
      }
      seenIds.add(derivedId);
    }
  }
}

export function buildMacroChartTemplate(
  input: SaveMacroTemplateInput,
  resolvedIndicators: ReadonlyMap<string, ResolvedInstrument>,
  options: { id: string; folderId: string | null; createdAtIso: string },
): MacroChartTemplate {
  const layoutMode = input.charts.length as 1 | 2 | 3 | 4 | 5 | 6;
  const usedKeys = new Set<string>();
  const selectedKeys: string[] = [];
  const slotAssignment: MacroSlotAssignment = {};
  const seriesVisualMap: MacroSeriesVisualConfigMap = {};
  const seriesCalcConfigMap: MacroSeriesCalcConfigMap = {};
  const slotTitles: Partial<Record<number, string>> = {};
  const slotShowTitles: Partial<Record<number, boolean>> = {};
  const slotSeriesOrder: Partial<Record<number, string[]>> = {};
  const chartIntroNotes: Record<string, string> = {};

  for (let slot = 0; slot < input.charts.length; slot += 1) {
    const chart = input.charts[slot]!;
    slotTitles[slot] = chart.title;
    slotShowTitles[slot] = true;
    const orderedKeys: string[] = [];
    if (chart.chartIntro) chartIntroNotes[String(slot)] = chart.chartIntro;

    for (const item of chart.series) {
      const resolved = resolvedIndicators.get(item.indicatorId);
      if (!resolved) {
        throw new MarketError("INVALID_INPUT", `存在无效的宏观指标 ID：${item.indicatorId}`);
      }
      const calcConfig = normalizeCalcConfig(item.transform);
      const key = allocateSeriesKey(usedKeys, resolved.catalogKey, slot, calcConfig?.op);
      selectedKeys.push(key);
      orderedKeys.push(key);
      slotAssignment[key] = slot;
      seriesVisualMap[key] = normalizeVisualConfig(item);
      if (calcConfig) seriesCalcConfigMap[key] = calcConfig;
    }
    slotSeriesOrder[slot] = orderedKeys;
  }

  const derivedCalcs: MacroDerivedCalc[] = [];
  const derivedInputs = input.derivedSeries ?? [];
  if (derivedInputs.length > 0) {
    const ensureInputKey = (rawId: string): string => {
      const resolved = resolvedIndicators.get(rawId);
      if (!resolved) {
        throw new MarketError("INVALID_INPUT", `存在无效的宏观指标 ID：${rawId}`);
      }
      if (!usedKeys.has(resolved.catalogKey)) {
        usedKeys.add(resolved.catalogKey);
        selectedKeys.push(resolved.catalogKey);
        slotAssignment[resolved.catalogKey] = null;
      }
      return resolved.catalogKey;
    };

    for (let i = 0; i < derivedInputs.length; i += 1) {
      const item = derivedInputs[i]!;
      const derivedId = item.id ?? `d${i + 1}`;
      const leftKey = ensureInputKey(item.leftIndicatorId);
      const rightKey = ensureInputKey(item.rightIndicatorId);
      const calcKey = `calc:${derivedId}`;
      derivedCalcs.push({
        id: derivedId,
        leftKey,
        rightKey,
        op: item.op,
        name: item.name,
        ...(item.leftScale !== undefined ? { leftScale: item.leftScale } : {}),
        ...(item.rightScale !== undefined ? { rightScale: item.rightScale } : {}),
        ...(item.scale !== undefined ? { scale: item.scale } : {}),
        ...(item.postOp ? { postOp: item.postOp } : {}),
        ...(item.unitLabel ? { unitLabel: item.unitLabel } : {}),
      });
      slotAssignment[calcKey] = item.chartIndex;
      seriesVisualMap[calcKey] = normalizeVisualConfig(item);
      slotSeriesOrder[item.chartIndex] = [...(slotSeriesOrder[item.chartIndex] ?? []), calcKey];
    }
  }

  if (selectedKeys.length > MAX_MACRO_TEMPLATE_SERIES) {
    throw new MarketError(
      "INVALID_INPUT",
      `单模板最多包含 ${MAX_MACRO_TEMPLATE_SERIES} 条指标序列（含派生计算底层指标后共 ${selectedKeys.length} 条）`,
    );
  }

  const displayConfig: MacroChartDisplayConfig = {
    ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
    slotTitles,
    slotShowTitles,
    slotSeriesOrder,
  };

  return {
    id: options.id,
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    ...(Object.keys(chartIntroNotes).length > 0 ? { chartIntroNotes } : {}),
    selectedKeys,
    layoutMode,
    slotAssignment,
    seriesVisualMap,
    displayConfig,
    seriesCalcConfigMap,
    derivedCalcs,
    createdAtIso: options.createdAtIso,
    ...(options.folderId ? { folderId: options.folderId } : {}),
  };
}

function canonicalMacroTemplateContent(template: MacroChartTemplate) {
  const activeKeys = [
    ...template.selectedKeys,
    ...(template.derivedCalcs ?? []).map((calc) => `calc:${calc.id}`),
  ];
  const sortedActiveKeys = [...new Set(activeKeys)].sort();

  const slotAssignment = Object.fromEntries(
    sortedActiveKeys.map((key) => [
      key,
      template.slotAssignment[key] === undefined ? 0 : template.slotAssignment[key],
    ]),
  );

  const seriesVisualMap = Object.fromEntries(
    sortedActiveKeys.map((key) => {
      const cfg = template.seriesVisualMap[key];
      return [
        key,
        {
          axis: cfg?.axis ?? "left",
          chartType: cfg?.chartType ?? "line",
          color: cfg?.color?.toLowerCase() ?? null,
          inverse: cfg?.inverse === true,
        },
      ];
    }),
  );

  const seriesCalcConfigMap = Object.fromEntries(
    Object.entries(template.seriesCalcConfigMap ?? {})
      .filter(([, cfg]) => !isNoopTransform(cfg))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  const slotTitles = Array.from({ length: template.layoutMode }, (_, slot) => template.displayConfig?.slotTitles?.[slot] ?? null);
  const slotShowTitles = Array.from({ length: template.layoutMode }, (_, slot) => template.displayConfig?.slotShowTitles?.[slot] !== false);
  const slotSeriesOrder = Array.from({ length: template.layoutMode }, (_, slot) => template.displayConfig?.slotSeriesOrder?.[slot] ?? null);

  const chartIntroNotes = template.chartIntroNotes
    ? Object.fromEntries(
        Object.entries(template.chartIntroNotes)
          .filter(([, text]) => Boolean(text.trim()))
          .sort(([a], [b]) => a.localeCompare(b)),
      )
    : null;

  return {
    name: template.name.trim(),
    folderId: template.folderId ?? null,
    description: template.description?.trim() || null,
    chartIntroNotes: chartIntroNotes && Object.keys(chartIntroNotes).length > 0 ? chartIntroNotes : null,
    layoutMode: template.layoutMode,
    selectedKeys: template.selectedKeys,
    slotAssignment,
    seriesVisualMap,
    slotTitles,
    slotShowTitles,
    slotSeriesOrder,
    seriesCalcConfigMap,
    derivedCalcs: template.derivedCalcs ?? [],
  };
}

function emptyUserPrefs(): MacroChartPrefs {
  return {
    version: 2,
    layoutMode: 1,
    selectedKeys: [],
    slotAssignment: {},
    seriesVisualMap: {},
    displayConfig: { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG },
    seriesCalcConfigMap: {},
    derivedCalcs: [],
    templates: [],
    templateFolders: [],
    activeTemplateId: null,
  };
}

export async function saveMacroTemplateForUser(
  userId: string,
  rawInput: SaveMacroTemplateInput,
): Promise<MacroTemplateSaveResult> {
  validateMacroTemplateStructure(rawInput);

  const allIndicatorIds = [
    ...rawInput.charts.flatMap((chart) => chart.series.map((item) => item.indicatorId)),
    ...(rawInput.derivedSeries ?? []).flatMap((item) => [item.leftIndicatorId, item.rightIndicatorId]),
  ];
  const resolvedIndicators = await resolveMacroTemplateIndicators(allIndicatorIds);

  return prisma.$transaction(async (tx) => {
    // Serialize per-user template name, folder, and capacity checks.
    await tx.$queryRaw`SELECT id FROM public."User" WHERE id = ${userId} FOR UPDATE`;
    const row = await tx.userMacroChartPrefs.findUnique({ where: { userId } });
    const currentPrefs = (row ? sanitizeMacroChartPrefs(row.prefs as unknown) : null) ?? emptyUserPrefs();

    const userFolders: MacroTemplateFolder[] = (currentPrefs.templateFolders ?? []).filter(
      (folder) => folder.scope === "user",
    );

    let resolvedFolderId: string | null = null;
    let folderToAdd: MacroTemplateFolder | null = null;

    if (rawInput.folderId) {
      const owned = userFolders.find((folder) => folder.id === rawInput.folderId);
      if (!owned) {
        throw new MarketError("FOLDER_NOT_FOUND", "未找到属于你的宏观模板文件夹");
      }
      resolvedFolderId = owned.id;
    } else if (rawInput.folderName) {
      const matched = userFolders.find((folder) => folder.name.trim() === rawInput.folderName);
      if (matched) {
        resolvedFolderId = matched.id;
      } else {
        if (userFolders.length >= MAX_USER_MACRO_FOLDERS) {
          throw new TemplateStoreError(
            "TEMPLATE_LIMIT",
            `最多创建 ${MAX_USER_MACRO_FOLDERS} 个宏观模板文件夹，请先在网站管理文件夹`,
          );
        }
        const createdFolder = createMacroTemplateFolder(rawInput.folderName, "user");
        const suffix = randomBytes(3).toString("hex");
        folderToAdd = { ...createdFolder, id: `${createdFolder.id}-${suffix}` };
        resolvedFolderId = folderToAdd.id;
      }
    }

    const nowIso = new Date().toISOString();
    const generatedId = `tpl-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const candidate = buildMacroChartTemplate(rawInput, resolvedIndicators, {
      id: generatedId,
      folderId: resolvedFolderId,
      createdAtIso: nowIso,
    });

    const userTemplates = (currentPrefs.templates ?? []).filter((tpl) => !tpl.builtIn);
    const existing = userTemplates.find((tpl) => tpl.name.trim() === rawInput.name);

    if (existing) {
      if (
        !isDeepStrictEqual(
          canonicalMacroTemplateContent(existing),
          canonicalMacroTemplateContent(candidate),
        )
      ) {
        throw new TemplateStoreError(
          "TEMPLATE_NAME_EXISTS",
          "已有同名宏观模板且内容不同，请换一个名称另存",
        );
      }
      return {
        created: false,
        template: existing,
        updatedAt: existing.createdAtIso,
      };
    }

    if (userTemplates.length >= MAX_USER_MACRO_TEMPLATES) {
      throw new TemplateStoreError(
        "TEMPLATE_LIMIT",
        `最多保存 ${MAX_USER_MACRO_TEMPLATES} 个宏观模板，请先在网站管理模板`,
      );
    }

    const nextPrefs = sanitizeMacroChartPrefs({
      ...currentPrefs,
      templates: [candidate, ...(currentPrefs.templates ?? [])],
      templateFolders: folderToAdd ? [...userFolders, folderToAdd] : userFolders,
    });
    if (!nextPrefs) {
      throw new MarketError("INVALID_INPUT", "宏观模板配置格式不合法");
    }

    const json = nextPrefs as unknown as Prisma.InputJsonValue;
    await tx.userMacroChartPrefs.upsert({
      where: { userId },
      create: { userId, prefs: json },
      update: { prefs: json },
    });

    const savedTemplate =
      nextPrefs.templates?.find((tpl) => tpl.id === candidate.id) ?? candidate;

    return {
      created: true,
      template: savedTemplate,
      updatedAt: savedTemplate.createdAtIso,
    };
  });
}
