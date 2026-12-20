import type { GoldPriceInstrumentDef } from "../goldPrices/catalog";
import { YAHOO_CHART_SOURCE } from "../yahooGold/catalog";

/**
 * WTI 原油期货——标准基础序列（2026-09-22）。
 *
 * 为什么不用 FRED DCOILWTICO：那是 EIA 库欣现货，FRED 每周三才批量更新一次，
 * 最新观测常滞后 5–7 个交易日（2026-09-22 时 FRED 停在 09-15，而期间 WTI 从 107 跌到 90），
 * 对「最近 1/4 周市场在交易什么」的高频判断没法用。
 * 改用 NYMEX WTI 连续期货收盘价（Yahoo CL=F），当日更新；整段只用这一个源，不与 EIA 现货拼接。
 * 口径差：与 DCOILWTICO 同日中位差 1.15%、P95 3.3%（2024-01 起 674 天重叠），
 * 是期货近月与现货的基差，不是日期错位。
 * ⚠ Yahoo 对 2020-04-20 的负结算价做了清洗（全历史最低 10.01），不代表交易所记录。
 * sched_fred_DCOILWTICO 保留，CPI 分析等按月均使用它的地方不受影响。
 */
export const WTI_FUTURES_CODE = "nymex_wti_futures";
export const WTI_FUTURES_SYMBOL = "CL=F";
export const YAHOO_WTI_PACKAGE_ID = "us.yahoo.nymex_wti";

export const BRENT_FUTURES_CODE = "ice_brent_futures";
export const BRENT_FUTURES_SYMBOL = "BZ=F";
export const RBOB_FUTURES_CODE = "nymex_rbob_futures";
export const RBOB_FUTURES_SYMBOL = "RB=F";
export const ULSD_FUTURES_CODE = "nymex_ulsd_futures";
export const ULSD_FUTURES_SYMBOL = "HO=F";
export const YAHOO_ENERGY_FUTURES_PACKAGE_ID = "us.yahoo.energy_futures";

export const OIL_PRICE_INSTRUMENTS: readonly GoldPriceInstrumentDef[] = [
  {
    code: WTI_FUTURES_CODE,
    name: "期货收盘价(连续):NYMEX WTI原油",
    nameEn: "NYMEX WTI Crude Oil Futures Continuous Close (CL=F)",
    shortName: "WTI原油期货",
    description:
      "NYMEX WTI 原油期货连续合约已完成交易时段收盘价（Yahoo CL=F），美元/桶；不是交易所最终结算价。换月规则由 Yahoo 决定。",
    unit: "美元/桶",
    freqLabel: "日",
    source: {
      id: YAHOO_CHART_SOURCE.id,
      name: "NYMEX（Yahoo 行情）",
      seriesKey: WTI_FUTURES_SYMBOL,
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(WTI_FUTURES_SYMBOL)}`,
      officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/light-sweet-crude.html",
    },
    scrape: {
      provider: "yahoo_chart",
      symbol: WTI_FUTURES_SYMBOL,
      completedSessionsOnly: "true",
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(WTI_FUTURES_SYMBOL)}`,
    },
    acquisitionMethod: "yahoo_chart",
    acquisitionLabel: `行情接口 Yahoo ${WTI_FUTURES_SYMBOL}`,
    // 6h 探测；依上游交易时段结束+15min确认日线，不把未完成 bar 写成收盘价。
    releaseRule: { type: "probe_interval", intervalHours: 6 },
    packageId: YAHOO_WTI_PACKAGE_ID,
    expectedStart: "2000-08-23",
    minValue: 10,
    maxValue: 300,
  },
  {
    code: BRENT_FUTURES_CODE,
    name: "期货收盘价(连续):Brent原油",
    nameEn: "Brent Crude Oil Last Day Financial Futures Continuous Close (BZ=F)",
    shortName: "Brent原油期货",
    description:
      "NYMEX/CME Brent 原油金融期货连续合约已完成交易时段收盘价（Yahoo BZ=F，锚定 ICE Brent），美元/桶；不是交易所最终结算价。换月规则由 Yahoo 决定。",
    unit: "美元/桶",
    freqLabel: "日",
    source: {
      id: YAHOO_CHART_SOURCE.id,
      name: "NYMEX/ICE Brent（Yahoo 行情）",
      seriesKey: BRENT_FUTURES_SYMBOL,
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(BRENT_FUTURES_SYMBOL)}`,
      officialUrl: "https://www.cmegroup.com/markets/energy/crude-oil/brent-crude-oil-last-day.html",
    },
    scrape: {
      provider: "yahoo_chart",
      symbol: BRENT_FUTURES_SYMBOL,
      completedSessionsOnly: "true",
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(BRENT_FUTURES_SYMBOL)}`,
    },
    acquisitionMethod: "yahoo_chart",
    acquisitionLabel: `行情接口 Yahoo ${BRENT_FUTURES_SYMBOL}`,
    releaseRule: { type: "probe_interval", intervalHours: 6 },
    packageId: YAHOO_ENERGY_FUTURES_PACKAGE_ID,
    expectedStart: "2007-07-30",
    minValue: 10,
    maxValue: 300,
  },
  {
    code: RBOB_FUTURES_CODE,
    name: "期货收盘价(连续):NYMEX RBOB汽油",
    nameEn: "NYMEX RBOB Gasoline Futures Continuous Close (RB=F)",
    shortName: "RBOB汽油期货",
    description:
      "NYMEX RBOB 汽油期货连续合约已完成交易时段收盘价（Yahoo RB=F），美元/加仑；用于盘面实时汽油裂解与 3-2-1 裂解价差计算。换月规则由 Yahoo 决定。",
    unit: "美元/加仑",
    freqLabel: "日",
    source: {
      id: YAHOO_CHART_SOURCE.id,
      name: "NYMEX（Yahoo 行情）",
      seriesKey: RBOB_FUTURES_SYMBOL,
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(RBOB_FUTURES_SYMBOL)}`,
      officialUrl: "https://www.cmegroup.com/markets/energy/refined-products/rbob-gasoline.html",
    },
    scrape: {
      provider: "yahoo_chart",
      symbol: RBOB_FUTURES_SYMBOL,
      completedSessionsOnly: "true",
      decimals: "4",
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(RBOB_FUTURES_SYMBOL)}`,
    },
    acquisitionMethod: "yahoo_chart",
    acquisitionLabel: `行情接口 Yahoo ${RBOB_FUTURES_SYMBOL}`,
    releaseRule: { type: "probe_interval", intervalHours: 6 },
    packageId: YAHOO_ENERGY_FUTURES_PACKAGE_ID,
    expectedStart: "2000-11-01",
    minValue: 0.2,
    maxValue: 15,
  },
  {
    code: ULSD_FUTURES_CODE,
    name: "期货收盘价(连续):NYMEX 纽约港超低硫柴油（HO）",
    nameEn: "NYMEX NY Harbor ULSD Futures Continuous Close (HO=F)",
    shortName: "ULSD柴油期货",
    description:
      "NYMEX 纽约港超低硫柴油（原取暖油）期货连续合约已完成交易时段收盘价（Yahoo HO=F），美元/加仑；用于盘面实时柴油裂解与 3-2-1 裂解价差计算。换月规则由 Yahoo 决定。",
    unit: "美元/加仑",
    freqLabel: "日",
    source: {
      id: YAHOO_CHART_SOURCE.id,
      name: "NYMEX（Yahoo 行情）",
      seriesKey: ULSD_FUTURES_SYMBOL,
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(ULSD_FUTURES_SYMBOL)}`,
      officialUrl: "https://www.cmegroup.com/markets/energy/refined-products/heating-oil.html",
    },
    scrape: {
      provider: "yahoo_chart",
      symbol: ULSD_FUTURES_SYMBOL,
      completedSessionsOnly: "true",
      decimals: "4",
      url: `${YAHOO_CHART_SOURCE.baseUrl}/${encodeURIComponent(ULSD_FUTURES_SYMBOL)}`,
    },
    acquisitionMethod: "yahoo_chart",
    acquisitionLabel: `行情接口 Yahoo ${ULSD_FUTURES_SYMBOL}`,
    releaseRule: { type: "probe_interval", intervalHours: 6 },
    packageId: YAHOO_ENERGY_FUTURES_PACKAGE_ID,
    expectedStart: "2000-09-01",
    minValue: 0.2,
    maxValue: 15,
  },
];
