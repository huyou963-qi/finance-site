import {
  FORMULA_PRESETS,
  type FormulaIndicatorId,
  type FormulaPreset,
  type IndicatorParameter,
} from "./formulaIndicators";
import { DEFAULT_INDICATOR_SETTINGS } from "./indicatorSettings";

export type ClassicIndicatorId = "volume" | "kdj" | "macd" | "rsi" | "ttmpe";
export type SubPaneContent = ClassicIndicatorId | FormulaIndicatorId;

const { kdj, macd, rsi } = DEFAULT_INDICATOR_SETTINGS;
const parameter = (key: string, label: string, initial: number, min: number, max: number): IndicatorParameter => (
  { key, label, initial, min, max }
);

export const CLASSIC_INDICATORS = [
  { id: "volume", name: "成交量", category: "volume", summary: "每根 K 线的成交量", quick: true },
  { id: "macd", name: "MACD", category: "trend", summary: "快慢均线差、信号线与柱状差值", quick: true, parameters: [
    parameter("fast", "快", macd.fast, 1, 200),
    parameter("slow", "慢", macd.slow, 2, 400),
    parameter("signal", "信号", macd.signal, 1, 100),
  ] },
  { id: "rsi", name: "RSI", category: "momentum", summary: "衡量价格涨跌强弱", quick: true, parameters: [
    parameter("period", "周期", rsi.period, 2, 250),
  ] },
  { id: "kdj", name: "KDJ", category: "momentum", summary: "收盘价在近期高低区间中的位置与平滑值", quick: true, parameters: [
    parameter("n", "N", kdj.n, 1, 250),
    parameter("m1", "M1", kdj.m1, 1, 50),
    parameter("m2", "M2", kdj.m2, 1, 50),
  ] },
  { id: "ttmpe", name: "TTM PE", category: "valuation", summary: "基于过去 12 个月每股收益的市盈率", quick: false },
] as const satisfies readonly {
  id: ClassicIndicatorId; name: string; category: "volume" | "trend" | "momentum" | "valuation";
  summary: string; quick: boolean; parameters?: readonly IndicatorParameter[];
}[];

export type SubPaneIndicator = { id: SubPaneContent; name: string; summary: string; category: string; quick?: boolean; unavailable?: string; source?: string };

export function presetParameters(preset: FormulaPreset, values: Readonly<Record<string, number>> | undefined) {
  return preset.parameters?.map(parameter => ({
    ...parameter,
    value: values?.[parameter.key] ?? parameter.initial,
  })) ?? [];
}

export function presetSource(preset: FormulaPreset, values: Readonly<Record<string, number>> | undefined): string {
  return presetParameters(preset, values).reduce((source, parameter) => (
    source.replace(new RegExp(`\\b${parameter.key}:=\\d+`), `${parameter.key}:=${parameter.value}`)
  ), preset.source);
}

const SETTINGS_KEY = "market-indicator-preset-parameters-v1";
export type PresetSettings = Record<string, Record<string, number>>;

export function loadPresetSettings(): PresetSettings {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    const settings: PresetSettings = {};
    for (const preset of FORMULA_PRESETS) {
      for (const parameter of preset.parameters ?? []) {
        const n = value?.[preset.id]?.[parameter.key];
        if (Number.isInteger(n) && n >= parameter.min && n <= parameter.max) {
          (settings[preset.id] ??= {})[parameter.key] = n;
        }
      }
    }
    return settings;
  } catch {
    return {};
  }
}

export function savePresetSettings(settings: PresetSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
  catch { /* storage unavailable */ }
}
