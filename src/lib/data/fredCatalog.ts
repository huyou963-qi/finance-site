import { PRIVATE_CREDIT_FRED_SERIES } from "./scheduler/usPrivateCreditCatalog";
import { CONSUMER_STRUCTURE_SERIES } from "./scheduler/consumerStructureCatalog";
import { US_MONEY_CREDIT_SERIES } from "./scheduler/usMoneyCreditCatalog";
import { CP_FRED_SERIES } from "./scheduler/usFinancing/catalog";
/**
 * 统一宏观指标目录：
 * - 顶层按国家组织（主要经济体）；
 * - 国家下按主题分类；
 * - 指标键采用 `provider:...` 形式，便于后续接入更多数据源。
 */
import { InstrumentKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildCotCatalogCountry } from "@/lib/data/cot/cotCatalog";
import {
  consolidatePriceIndexCpi,
  mergeCatalogGroups,
  presentUsCpiAsYoy,
} from "@/lib/data/catalogTree";
import {
  applyCatalogLayout,
  loadMacroCatalogLayout,
} from "@/lib/data/catalogLayout";
import { loadExcludedCatalogKeys } from "@/lib/data/catalogExclusions";
import { resolveUsCatalogPlacement } from "@/lib/data/usCatalogTaxonomy";
import {
  ONBOARDING_STATUS_COMPLETE,
  ONBOARDING_STATUS_PENDING,
  fredCatalogKey,
  readOnboardingStatus,
} from "@/lib/data/indicatorOnboarding";
import { US_BOP_SUPPLEMENTAL_FRED_SERIES } from "@/lib/data/scheduler/usBalanceOfPaymentsFredSeedCatalog";

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export type UnifiedCatalogFrequency = "日" | "周" | "月" | "季度" | "年";
export type UnifiedCatalogProvider = "fred" | "wb" | "mds";

export type UnifiedCatalogItem = {
  key: string;
  label: string;
  /** 英文展示名（库内 Instrument.nameEn）；英文站优先显示，没有时按词典翻译 label */
  labelEn?: string;
  frequency: UnifiedCatalogFrequency;
  provider: UnifiedCatalogProvider;
  countryCode: string;
  categoryName: string;
};

export type UnifiedCatalogSubgroup = {
  name: string;
  items: UnifiedCatalogItem[];
};

export type UnifiedCatalogGroup = {
  name: string;
  items: UnifiedCatalogItem[];
  /** 分类下子层，如 价格指数 → CPI */
  subgroups?: UnifiedCatalogSubgroup[];
};

export type UnifiedCatalogCountry = {
  code: string;
  name: string;
  categories: UnifiedCatalogGroup[];
};

type CountryDef = { code: string; name: string };

export const MACRO_MAJOR_COUNTRIES: readonly CountryDef[] = [
  { code: "US", name: "美国" },
  { code: "CN", name: "中国" },
  { code: "JP", name: "日本" },
  { code: "EU", name: "欧盟27国" },
  { code: "EA", name: "欧元区" },
  { code: "DE", name: "德国" },
  { code: "FR", name: "法国" },
  { code: "IT", name: "意大利" },
  { code: "ES", name: "西班牙" },
  { code: "NL", name: "荷兰" },
  { code: "PL", name: "波兰" },
  { code: "GB", name: "英国" },
  { code: "CH", name: "瑞士" },
  { code: "IN", name: "印度" },
  { code: "BR", name: "巴西" },
  { code: "KR", name: "韩国" },
  { code: "CA", name: "加拿大" },
  { code: "AU", name: "澳大利亚" },
  { code: "MX", name: "墨西哥" },
  { code: "ID", name: "印度尼西亚" },
  { code: "SA", name: "沙特阿拉伯" },
  { code: "ZA", name: "南非" },
] as const;

const COUNTRY_NAME_BY_CODE = new Map(MACRO_MAJOR_COUNTRIES.map((x) => [x.code, x.name]));

/** 独立国际/市场数据源作为目录根节点；节点内部仍使用统一九大经济主题。 */
export const INDEPENDENT_SOURCE_DIRECTORIES = {
  WORLD_BANK: { code: "SRC_WORLDBANK", name: "世界银行" },
  BIS: { code: "SRC_BIS", name: "国际清算银行（BIS）" },
  IMF: { code: "SRC_IMF", name: "国际货币基金组织（IMF）" },
  WTO: { code: "SRC_WTO", name: "世界贸易组织（WTO）" },
  CFTC: { code: "SRC_CFTC", name: "美国商品期货交易委员会（CFTC）" },
  OWID: { code: "SRC_OWID", name: "世界能源统计（OWID / EI）" },
} as const;

const INDEPENDENT_SOURCE_DIRECTORY_BY_CODE = new Map<string, string>(
  Object.values(INDEPENDENT_SOURCE_DIRECTORIES).map((source) => [source.code, source.name]),
);

type IndependentSourceDirectory =
  (typeof INDEPENDENT_SOURCE_DIRECTORIES)[keyof typeof INDEPENDENT_SOURCE_DIRECTORIES];

function independentSourceDirectory(
  sourceId: string | null | undefined,
  sourceName: string | null | undefined,
): IndependentSourceDirectory | null {
  const text = `${sourceId ?? ""} ${sourceName ?? ""}`.toLowerCase();
  if (/\b(worldbank|world-bank|world bank)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.WORLD_BANK;
  if (/\b(bis|bank for international settlements)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.BIS;
  if (/\b(imf|international monetary fund)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.IMF;
  if (/\b(wto|world trade organization)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.WTO;
  if (/\b(cftc|commodity futures trading commission)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.CFTC;
  if (/\b(owid|our world in data|energy institute)\b/.test(text)) return INDEPENDENT_SOURCE_DIRECTORIES.OWID;
  return null;
}

type FredDef = {
  id: string;
  label: string;
  category: string;
  frequency: UnifiedCatalogFrequency;
};

const FRED_US_ITEMS: readonly FredDef[] = [
  ...PRIVATE_CREDIT_FRED_SERIES.map(row => ({
    id: row.id, label: row.zh, category: "金融条件与银行", frequency: "季度" as const,
  })),
  ...CONSUMER_STRUCTURE_SERIES.map(row => ({ id: row.fredId, label: row.name, category: "国内贸易与消费", frequency: "月" as const })),
  { id: "BOGZ1FL193020005Q", label: "家庭活期存款与现金（家庭部门）", category: "金融条件与银行", frequency: "季度" },
  { id: "BOGZ1FL193030205Q", label: "家庭其他存款（含定期与储蓄存款，IMA）", category: "金融条件与银行", frequency: "季度" },
  { id: "BOGZ1FL193034005Q", label: "家庭货币市场基金份额（家庭部门）", category: "金融条件与银行", frequency: "季度" },
  { id: "RCCCBACTIVEUTILPCT50", label: "大型银行信用卡额度使用率（活跃账户，第50百分位）", category: "金融条件与银行", frequency: "季度" },
  { id: "RCCCBACTIVEUTILPCT75", label: "大型银行信用卡额度使用率（活跃账户，第75百分位）", category: "金融条件与银行", frequency: "季度" },
  { id: "RCCCBACTIVEUTILPCT90", label: "大型银行信用卡额度使用率（活跃账户，第90百分位）", category: "金融条件与银行", frequency: "季度" },
  ...US_MONEY_CREDIT_SERIES.filter(r => r.fredId !== "M2SL").map(r => ({ id: r.fredId, label: r.name, category: r.category, frequency: r.freqLabel })),
  ...CP_FRED_SERIES.map((row) => ({ id: row.fredId, label: row.displayName, category: "利率与债券", frequency: "周" as const })),
  { id: "GDPC1", label: "实际 GDP（季调，十亿美元）", category: "国民经济核算", frequency: "季度" },
  { id: "GDP", label: "名义 GDP（季调，十亿美元）", category: "国民经济核算", frequency: "季度" },
  { id: "A191RL1Q225SBEA", label: "实际 GDP 环比年化（%）", category: "国民经济核算", frequency: "季度" },
  { id: "FINSLC1", label: "实际最终销售（十亿美元）", category: "国民经济核算", frequency: "季度" },
  { id: "RECPROUSM156N", label: "平滑衰退概率（Chauvet-Piger）", category: "领先与深度", frequency: "月" },
  { id: "SAHMREALTIME", label: "Sahm 规则实时值（pp）", category: "领先与深度", frequency: "月" },
  { id: "W875RX1", label: "实际个人收入(除转移支付,十亿美元)", category: "国内贸易与消费", frequency: "月" },
  { id: "CMRMTSPL", label: "实际制造与贸易销售（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "DSPIC96", label: "实际可支配个人收入（十亿美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "INDPRO", label: "工业生产指数（2017=100）", category: "工业", frequency: "月" },
  { id: "IPMAN", label: "工业生产·制造业（NAICS）", category: "工业", frequency: "月" },
  { id: "DGORDER", label: "耐用品新订单（百万美元）", category: "工业", frequency: "月" },
  { id: "ADXTNO", label: "耐用品(除运输)新订单（百万美元）", category: "工业", frequency: "月" },
  { id: "NEWORDER", label: "非国防资本品(除飞机)新订单（百万美元）", category: "工业", frequency: "月" },
  { id: "AMDMUO", label: "耐用品未完成订单（百万美元）", category: "工业", frequency: "月" },
  { id: "AMTMTI", label: "制造业库存（百万美元）", category: "工业", frequency: "月" },
  { id: "MCUMFN", label: "制造业产能利用率（%）", category: "工业", frequency: "月" },
  { id: "BUSINV", label: "总商业库存（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "ISRATIO", label: "总业务库销比", category: "国内贸易与消费", frequency: "月" },
  { id: "MNFCTRIRSA", label: "制造业库销比", category: "国内贸易与消费", frequency: "月" },
  { id: "CPIAUCSL", label: "CPI（全部城市消费者）", category: "CPI 综合", frequency: "月" },
  { id: "CPILFESL", label: "核心 CPI（剔除食物与能源）", category: "CPI 综合", frequency: "月" },
  { id: "CPIENGSL", label: "CPI 能源", category: "CPI 综合", frequency: "月" },
  { id: "CPIFABSL", label: "CPI 食品与饮料", category: "CPI 综合", frequency: "月" },
  { id: "CUSR0000SAH1", label: "CPI 住房（Shelter）", category: "CPI 住房", frequency: "月" },
  { id: "CUSR0000SEHA", label: "CPI 主要住所租金", category: "CPI 住房", frequency: "月" },
  { id: "CUSR0000SEHC", label: "CPI 业主等价租金（OER）", category: "CPI 住房", frequency: "月" },
  { id: "CUSR0000SACL1E", label: "CPI 核心商品（除食品能源）", category: "CPI 核心商品", frequency: "月" },
  { id: "CUSR0000SASLE", label: "CPI 核心服务（除能源服务）", category: "CPI 核心服务", frequency: "月" },
  { id: "CUSR0000SETA02", label: "CPI 二手车与卡车", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SETA01", label: "CPI 新车", category: "CPI 分项", frequency: "月" },
  { id: "CPIMEDSL", label: "CPI 医疗（聚合）", category: "CPI 分项", frequency: "月" },
  { id: "CPIUFDSL", label: "CPI 食品", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SAF11", label: "CPI 家庭食品", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEFV", label: "CPI 外出就餐", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SACE", label: "CPI 能源商品", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SETB01", label: "CPI 汽油（全部类型）", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEHE", label: "CPI 燃油及其他燃料", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEHF", label: "CPI 能源服务", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEHF01", label: "CPI 电力", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEHF02", label: "CPI 管道燃气服务", category: "CPI 分项", frequency: "月" },
  { id: "CPIAPPSL", label: "CPI 服装", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SAM1", label: "CPI 医疗护理商品", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SAS4", label: "CPI 交通运输服务", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SAM2", label: "CPI 医疗护理服务", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SETG01", label: "CPI 机票", category: "CPI 分项", frequency: "月" },
  { id: "CUSR0000SEHB", label: "CPI 外宿（酒店等）", category: "CPI 分项", frequency: "月" },
  { id: "CUUR0000SETB01", label: "CPI 汽油（全部类型，未季调）", category: "CPI 分项", frequency: "月" },
  { id: "CPILFENS", label: "核心 CPI（未季调）", category: "CPI 综合", frequency: "月" },
  { id: "PCEPI", label: "PCE 价格指数", category: "通胀驱动因子", frequency: "月" },
  { id: "PCEPILFE", label: "核心 PCE", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFIS", label: "PPI 最终需求", category: "通胀驱动因子", frequency: "月" },
  { id: "WPSFD49116", label: "PPI 核心最终需求（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIDGS", label: "PPI 最终需求商品（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIDFS", label: "PPI 最终需求食品（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIDES", label: "PPI 最终需求能源（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "WPSFD413", label: "PPI 商品除食品能源（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIDSS", label: "PPI 最终需求服务（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPITSS", label: "PPI 贸易服务（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIAWS", label: "PPI 运输与仓储服务（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPITWS", label: "PPI 其他服务（季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFID", label: "PPI 最终需求（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "WPUFD49116", label: "PPI 核心最终需求（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFDG", label: "PPI 最终需求商品（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFDF", label: "PPI 最终需求食品（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFDE", label: "PPI 最终需求能源（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "WPUFD413", label: "PPI 商品除食品能源（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIFDS", label: "PPI 最终需求服务（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPIDTS", label: "PPI 贸易服务（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPITAW", label: "PPI 运输与仓储服务（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "PPITTW", label: "PPI 其他服务（非季调）", category: "通胀驱动因子", frequency: "月" },
  { id: "WPUSI012011", label: "PPI 建材投入特殊指数（非季调，1982=100）", category: "通胀驱动因子", frequency: "月" },
  { id: "WPU0811", label: "PPI 软木木材（非季调，1982=100）", category: "通胀驱动因子", frequency: "月" },
  { id: "CES0500000003", label: "平均时薪（全体私营）", category: "就业与工资", frequency: "月" },
  { id: "T5YIE", label: "5Y 盈亏平衡通胀", category: "通胀驱动因子", frequency: "日" },
  { id: "T10YIE", label: "10Y 盈亏平衡通胀", category: "通胀驱动因子", frequency: "日" },
  { id: "T5YIFR", label: "5Y5Y 远期通胀预期", category: "通胀驱动因子", frequency: "日" },
  { id: "DCOILWTICO", label: "WTI 原油现货", category: "通胀驱动因子", frequency: "日" },
  { id: "DCOILBRENTEU", label: "Brent 原油现货（欧洲）", category: "通胀驱动因子", frequency: "日" },
  { id: "DDFUELNYH", label: "超低硫 2 号柴油现货（纽约港）", category: "通胀驱动因子", frequency: "日" },
  { id: "DGASNYH", label: "常规汽油现货（纽约港）", category: "通胀驱动因子", frequency: "日" },
  { id: "DGASUSGULF", label: "常规汽油现货（美国墨西哥湾）", category: "通胀驱动因子", frequency: "日" },
  { id: "GASDESLSW", label: "美国公路超低硫柴油零售均价", category: "通胀驱动因子", frequency: "周" },
  { id: "GASDESW", label: "美国 2 号柴油零售均价（1994 起）", category: "通胀驱动因子", frequency: "周" },
  { id: "GASREGW", label: "美国普通汽油零售均价（周度）", category: "通胀驱动因子", frequency: "周" },
  { id: "GASALLW", label: "美国全标号零售汽油均价（周度）", category: "通胀驱动因子", frequency: "周" },
  { id: "DHHNGSP", label: "亨利港天然气现货价格", category: "通胀驱动因子", frequency: "日" },
  { id: "DJFUELUSGULF", label: "航空煤油现货价格（美国墨西哥湾）", category: "通胀驱动因子", frequency: "日" },
  { id: "DHOILNYH", label: "2 号取暖油现货价格（纽约港）", category: "通胀驱动因子", frequency: "日" },
  { id: "UNRATE", label: "失业率（U-3，季调）", category: "就业与工资", frequency: "月" },
  { id: "PAYEMS", label: "非农就业人数（千人）", category: "就业与工资", frequency: "月" },
  { id: "ADPMNUSNERSA", label: "ADP 私营部门就业人数", category: "就业与工资", frequency: "月" },
  { id: "U6RATE", label: "U-6 广义失业率", category: "就业与工资", frequency: "月" },
  { id: "CIVPART", label: "劳动参与率", category: "就业与工资", frequency: "月" },
  { id: "LNS11300060", label: "25–54 岁劳动参与率", category: "就业与工资", frequency: "月" },
  { id: "AHETPI", label: "生产与非监督岗位平均时薪", category: "就业与工资", frequency: "月" },
  { id: "EMRATIO", label: "就业人口比", category: "就业与工资", frequency: "月" },
  { id: "UNEMPLOY", label: "失业人数（千人）", category: "就业与工资", frequency: "月" },
  { id: "UEMPMEAN", label: "平均失业周数", category: "领先与深度", frequency: "月" },
  { id: "AWHNONAG", label: "平均周工时（生产与非监督）", category: "就业与工资", frequency: "月" },
  { id: "JTSJOR", label: "岗位空缺率（非农）", category: "劳动力流动", frequency: "月" },
  { id: "JTSQUR", label: "离职率（非农）", category: "劳动力流动", frequency: "月" },
  { id: "JTSHIR", label: "雇佣率（非农）", category: "劳动力流动", frequency: "月" },
  { id: "JTSJOL", label: "岗位空缺人数（非农，千人）", category: "劳动力流动", frequency: "月" },
  { id: "ICSA", label: "初请失业金人数", category: "领先与深度", frequency: "周" },
  { id: "CCSA", label: "续请失业金人数", category: "领先与深度", frequency: "周" },
  { id: "USPRIV", label: "私营部门非农就业（千人）", category: "就业结构", frequency: "月" },
  { id: "USGOVT", label: "政府部门就业（千人）", category: "就业结构", frequency: "月" },
  { id: "MANEMP", label: "制造业就业（千人）", category: "就业结构", frequency: "月" },
  { id: "FEDFUNDS", label: "联邦基金有效利率（%）", category: "银行与货币", frequency: "月" },
  { id: "DFEDTARU", label: "联邦基金目标利率上限（%）", category: "银行与货币", frequency: "日" },
  { id: "M2SL", label: "M2 货币供应量（十亿美元）", category: "银行与货币", frequency: "月" },
  { id: "WALCL", label: "美联储总资产（百万美元）", category: "银行与货币", frequency: "周" },
  { id: "WRESBAL", label: "准备金余额（百万美元）", category: "银行与货币", frequency: "周" },
  { id: "TREAST", label: "持有国债（证券持有，百万美元）", category: "银行与货币", frequency: "周" },
  { id: "WLRRAL", label: "逆回购协议余额（百万美元）", category: "银行与货币", frequency: "周" },
  { id: "WTREGEN", label: "美国财政部一般账户 TGA（百万美元）", category: "银行与货币", frequency: "周" },
  { id: "WSHOMCB", label: "美联储持有机构 MBS 余额（百万美元）", category: "银行与货币", frequency: "周" },
  { id: "SOFR", label: "担保隔夜融资利率 SOFR（%）", category: "利率与债券", frequency: "日" },
  { id: "IORB", label: "准备金利率 IORB（%）", category: "银行与货币", frequency: "日" },
  { id: "RRPONTSYAWARD", label: "ON RRP 利率（%）", category: "银行与货币", frequency: "日" },
  { id: "SRFTSYD", label: "美联储常备回购便利（SRF）操作利率（%）", category: "银行与货币", frequency: "日" },
  { id: "RPONTTLD", label: "SRF 使用量（隔夜回购接受量总计，十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "RPONTSYD", label: "SRF 使用量：美国国债抵押品（十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "RPONAGYD", label: "SRF 使用量：机构债抵押品（十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "RPONMBSD", label: "SRF 使用量：机构 MBS 抵押品（十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "RPONTSYSAD", label: "SRF 提交量：美国国债抵押品（十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "GS10", label: "10 年期美债收益率（%）", category: "利率与债券", frequency: "月" },
  { id: "GS2", label: "2 年期美债收益率（%）", category: "利率与债券", frequency: "月" },
  { id: "T10Y2Y", label: "10Y-2Y 国债期限利差（%）", category: "利率与债券", frequency: "日" },
  { id: "BAMLH0A0HYM2", label: "美国高收益债 OAS（%）", category: "利率与债券", frequency: "日" },
  { id: "DGS2", label: "2Y 国债收益率（日，%）", category: "利率与债券", frequency: "日" },
  { id: "DGS10", label: "10Y 国债收益率（日，%）", category: "利率与债券", frequency: "日" },
  { id: "DFII10", label: "10Y TIPS 实际收益率（%）", category: "利率与债券", frequency: "日" },
  { id: "T10Y3M", label: "10Y-3M 国债利差（%）", category: "利率与债券", frequency: "日" },
  { id: "BAMLC0A0CM", label: "投资级公司债 OAS（%）", category: "利率与债券", frequency: "日" },
  { id: "CBLBSNNCB", label: "非金融企业公司债存量（不含REITs，百万美元）", category: "利率与债券", frequency: "季度" },
  { id: "NCBCBLQ027S", label: "非金融企业公司债净发行（折年率，百万美元）", category: "利率与债券", frequency: "季度" },
  { id: "EFFR", label: "有效联邦基金利率（%）", category: "银行与货币", frequency: "日" },
  { id: "RRPONTSYD", label: "ON RRP 隔夜逆回购余额（十亿美元）", category: "银行与货币", frequency: "日" },
  { id: "NFCI", label: "Chicago Fed 全国金融条件指数", category: "银行与货币", frequency: "周" },
  { id: "ANFCI", label: "Chicago Fed 调整后全国金融条件指数", category: "银行与货币", frequency: "周" },
  { id: "DRTSCILM", label: "SLOOS 工商贷款收紧净比例（大中企业，%）", category: "银行与货币", frequency: "季度" },
  { id: "DRTSSP", label: "SLOOS 住宅按揭贷款收紧净比例（次级，%）", category: "银行与货币", frequency: "季度" },
  { id: "SUBLPDRCSC", label: "SLOOS 商业地产建筑与土地开发贷收紧净比例（%）", category: "银行与货币", frequency: "季度" },
  { id: "BUSLOANS", label: "工商业贷款存量（十亿美元）", category: "银行与货币", frequency: "月" },
  { id: "DRCCLACBS", label: "信用卡拖欠率（%）", category: "银行与货币", frequency: "季度" },
  { id: "DRBLACBS", label: "工商业贷款拖欠率（%）", category: "银行与货币", frequency: "季度" },
  { id: "DTWEXBGS", label: "美元名义广义指数", category: "对外贸易与汇率", frequency: "日" },
  { id: "DTWEXAFEGS", label: "AFE 美元指数", category: "对外贸易与汇率", frequency: "日" },
  { id: "DTWEXEMEGS", label: "EME 美元指数", category: "对外贸易与汇率", frequency: "日" },
  { id: "DEXUSEU", label: "美元/欧元汇率", category: "对外贸易与汇率", frequency: "日" },
  { id: "DEXJPUS", label: "日元/美元汇率", category: "对外贸易与汇率", frequency: "日" },
  { id: "BOPGSTB", label: "商品与服务贸易差额（百万美元）", category: "对外贸易与汇率", frequency: "月" },
  { id: "BOPTEXP", label: "出口（BOP，百万美元）", category: "对外贸易与汇率", frequency: "月" },
  { id: "BOPTIMP", label: "进口（BOP，百万美元）", category: "对外贸易与汇率", frequency: "月" },
  { id: "IEABC", label: "经常账户余额（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEABCS", label: "服务差额（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEABCPI", label: "初次收入差额（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEABCSI", label: "二次收入差额（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEAA", label: "美国取得对外金融资产（不含衍生品）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEAI", label: "美国发生对外金融负债（不含衍生品）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEANLF", label: "金融账户净借贷（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEAIDI", label: "直接投资负债流量（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEAIPI", label: "证券投资负债流量（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IEAIOI", label: "其他投资负债流量（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IIPUSNETIQ", label: "净国际投资头寸（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IIPDIRELMVQ", label: "直接投资负债存量（市场价值，百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IIPPORTLQ", label: "证券投资负债存量（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  { id: "IIPOTHELQ", label: "其他投资负债存量（百万美元）", category: "对外贸易与汇率", frequency: "季度" },
  ...US_BOP_SUPPLEMENTAL_FRED_SERIES.map((row) => ({
    id: row.fredId,
    label: `${row.displayName}（百万美元）`,
    category: `国际收支·${row.accountGroup}`,
    frequency: "季度" as const,
  })),
  { id: "IQ", label: "出口价格指数", category: "对外贸易与汇率", frequency: "月" },
  { id: "IR", label: "进口价格指数", category: "对外贸易与汇率", frequency: "月" },
  { id: "W369RG3Q066SBEA", label: "贸易条件指数", category: "对外贸易与汇率", frequency: "季度" },
  { id: "RSAFS", label: "零售销售总额（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSXFS", label: "零售销售（零售贸易，百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSFSXMV", label: "零售销售总额（不含机动车与零部件，百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "MARTSSM44Z72USS", label: "零售销售总额（不含加油站，百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "MARTSSM44W72USS", label: "零售销售总额（不含机动车与零部件、加油站，百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSMVPD", label: "零售销售：机动车与零部件经销商（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSAOMV", label: "零售销售：汽车及其他机动车经销商（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSFHFS", label: "零售销售：家具与家居用品店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSEAS", label: "零售销售：电子电器店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSBMGESD", label: "零售销售：建材园艺用品店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSDBS", label: "零售销售：食品与饮料店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSGCS", label: "零售销售：食品杂货店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSHPCS", label: "零售销售：健康与个人护理店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSGASS", label: "零售销售：加油站（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSCCAS", label: "零售销售：服装及饰品店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSSGHBMS", label: "零售销售：运动用品、爱好、乐器及书店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSGMS", label: "零售销售：综合商品店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSMSR", label: "零售销售：其他杂项零售店（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSNSR", label: "零售销售：无店铺零售商（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "RSFSDP", label: "零售销售：餐饮服务与饮品场所（百万美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "PCEC96", label: "实际个人消费支出（十亿美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "PCEDGC96", label: "实际 PCE 耐用品（十亿美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "PCESC96", label: "实际 PCE 服务（十亿美元）", category: "国内贸易与消费", frequency: "月" },
  { id: "PSAVERT", label: "个人储蓄率（%）", category: "国内贸易与消费", frequency: "月" },
  { id: "MEHOINUSA646N", label: "美国家庭中位收入（名义，美元）", category: "国内贸易与消费", frequency: "年" },
  { id: "MEHOINUSA672N", label: "美国家庭中位收入（实际，2025年美元）", category: "国内贸易与消费", frequency: "年" },
  { id: "TOTALSL", label: "总消费信贷（百万美元）", category: "银行与货币", frequency: "月" },
  { id: "REVOLSL", label: "循环消费信贷（百万美元）", category: "银行与货币", frequency: "月" },
  { id: "TNWBSHNO", label: "家庭净财富（百万美元）", category: "银行与货币", frequency: "季度" },
  { id: "TDSP", label: "家庭偿债比率（%）", category: "银行与货币", frequency: "季度" },
  { id: "CORCCACBS", label: "信用卡贷款核销率（%）", category: "银行与货币", frequency: "季度" },
  { id: "HOUST", label: "新屋开工（年化套数）", category: "固定资产与地产", frequency: "月" },
  { id: "PERMIT", label: "建筑许可（千套，SAAR）", category: "固定资产与地产", frequency: "月" },
  { id: "HOUST1F", label: "单户新屋开工（千套，SAAR）", category: "固定资产与地产", frequency: "月" },
  { id: "COMPUTSA", label: "住房完工（千套，SAAR）", category: "固定资产与地产", frequency: "月" },
  { id: "HSN1F", label: "新屋销售（千套，SAAR）", category: "固定资产与地产", frequency: "月" },
  { id: "MSACSR", label: "新屋可售月数", category: "固定资产与地产", frequency: "月" },
  { id: "MSPNHSUS", label: "新屋销售中位价（美元）", category: "固定资产与地产", frequency: "月" },
  { id: "MSPUS", label: "已售房屋中位价（季度，美元）", category: "固定资产与地产", frequency: "季度" },
  { id: "EXHOSLUSM495S", label: "成屋销售（套，SAAR）", category: "固定资产与地产", frequency: "月" },
  { id: "HOSMEDUSM052N", label: "成屋销售中位价（美元）", category: "固定资产与地产", frequency: "月" },
  { id: "HOSSUPUSM673N", label: "成屋可售月数", category: "固定资产与地产", frequency: "月" },
  { id: "HOSINVUSM495N", label: "成屋待售库存总量（套）", category: "固定资产与地产", frequency: "月" },
  { id: "ACTLISCOUUS", label: "全美活跃挂牌房源数（套）", category: "固定资产与地产", frequency: "月" },
  { id: "MEDDAYONMARUS", label: "全美挂牌中位天数（天）", category: "固定资产与地产", frequency: "月" },
  { id: "PRIREDCOUUS", label: "全美降价挂牌房源数（套）", category: "固定资产与地产", frequency: "月" },
  { id: "FIXHAI", label: "NAR 住房可负担性指数（固定利率）", category: "固定资产与地产", frequency: "月" },
  { id: "MORTGAGE30US", label: "30Y 抵押利率（%）", category: "固定资产与地产", frequency: "周" },
  { id: "MORTGAGE15US", label: "15Y 抵押利率（%）", category: "固定资产与地产", frequency: "周" },
  { id: "RHORUSQ156N", label: "自有住房率（%）", category: "固定资产与地产", frequency: "季度" },
  { id: "DRSFRMACBS", label: "单户住宅抵押贷款拖欠率（%）", category: "固定资产与地产", frequency: "季度" },
  { id: "HPIPONM226S", label: "FHFA 购房房价指数（月，季调，1991=100）", category: "固定资产与地产", frequency: "月" },
  { id: "USSTHPI", label: "FHFA 全交易房价指数（季，1980Q1=100）", category: "固定资产与地产", frequency: "季度" },
  { id: "PNFIC1", label: "实际私人非住宅固定投资（十亿美元）", category: "固定资产投资", frequency: "季度" },
  { id: "PRFIC1", label: "实际住宅固定投资（十亿美元）", category: "固定资产投资", frequency: "季度" },
  { id: "EXPGSC1", label: "实际出口（十亿美元）", category: "对外贸易及投资", frequency: "季度" },
  { id: "IMPGSC1", label: "实际进口（十亿美元）", category: "对外贸易及投资", frequency: "季度" },
  { id: "GCEC1", label: "实际政府消费支出与总投资（十亿美元）", category: "财政", frequency: "季度" },
  { id: "FYFSGDA188S", label: "联邦赤字/GDP（%）", category: "财政", frequency: "季度" },
  { id: "MTSDS133FMS", label: "联邦财政月度盈余/赤字（MTS，百万美元）", category: "财政", frequency: "月" },
  { id: "GFDEGDQ188S", label: "联邦公共债务/GDP（%）", category: "财政", frequency: "季度" },
  { id: "GFDEBTN", label: "联邦债务总额（含政府内部持有，百万美元）", category: "财政", frequency: "季度" },
  { id: "FYGFDPUN", label: "公众持有联邦债务（百万美元）", category: "财政", frequency: "季度" },
  { id: "FDHBFRBN", label: "美联储银行持有联邦债务（十亿美元）", category: "财政", frequency: "季度" },
  { id: "FDHBFIN", label: "外国及国际投资者持有联邦债务（十亿美元）", category: "财政", frequency: "季度" },
  { id: "FDHBPIN", label: "私人投资者持有联邦债务（含外国；十亿美元）", category: "财政", frequency: "季度" },
  { id: "GFDGDPA188S", label: "联邦债务总额/GDP（%）", category: "财政", frequency: "年" },
  { id: "FYGFGDQ188S", label: "公众持有债务/GDP（%）", category: "财政", frequency: "季度" },
  { id: "FYFRGDA188S", label: "联邦收入/GDP（%）", category: "财政", frequency: "年" },
  { id: "FYONGDA188S", label: "联邦净支出/GDP（%）", category: "财政", frequency: "年" },
  // 原 fiscal_fgcec1_yoy（调度器同比）已退役；基础序列入目录，同比在财政模板指标运算中计算
  { id: "FGCEC1", label: "实际联邦消费支出与总投资（十亿美元）", category: "财政", frequency: "季度" },
  { id: "FYOIGDA188S", label: "联邦利息支出/GDP（%）", category: "财政", frequency: "年" },
  { id: "A091RC1Q027SBEA", label: "联邦利息支出 NIPA（十亿美元，季调年化）", category: "财政", frequency: "季度" },
  { id: "CSUSHPINSA", label: "标普/Case-Shiller 房价指数", category: "固定资产与地产", frequency: "月" },
  { id: "UMCSENT", label: "密歇根大学消费者信心指数", category: "景气调查", frequency: "月" },
  { id: "CFNAI", label: "芝加哥联储全国活动指数", category: "景气调查", frequency: "月" },
  { id: "WEI", label: "周度经济指数（Lewis-Mertens-Stock）", category: "景气调查", frequency: "周" },
  { id: "FRGSHPUSM649NCIS", label: "Cass 货运指数：运量", category: "物流与出行", frequency: "月" },
  { id: "FRGEXPUSM649NCIS", label: "Cass 货运指数：运费支出", category: "物流与出行", frequency: "月" },
  { id: "RAILFRTCARLOADSD11", label: "铁路货运车皮数（季调，BTS）", category: "物流与出行", frequency: "月" },
  { id: "RAILFRTINTERMODALD11", label: "铁路联运箱量（季调，BTS）", category: "物流与出行", frequency: "月" },
  { id: "TSIFRGHT", label: "货运运输服务指数（季调）", category: "物流与出行", frequency: "月" },
  { id: "TRUCKD11", label: "卡车货运量指数（季调）", category: "物流与出行", frequency: "月" },
  { id: "USREC", label: "NBER 衰退指标（0/1）", category: "综合", frequency: "月" },
  { id: "VIXCLS", label: "VIX 波动率指数", category: "证券市场", frequency: "日" },
  { id: "VXVCLS", label: "CBOE S&P 500 3个月波动率指数", category: "证券市场", frequency: "日" },
  { id: "GACDISA066MSFRBNY", label: "纽约联储帝国州制造业指数（现况）", category: "景气调查", frequency: "月" },
  { id: "GACDFSA066MSFRBPHI", label: "费城联储制造业指数（现况）", category: "景气调查", frequency: "月" },
  { id: "BACTSAMFRBDAL", label: "达拉斯联储得州制造业展望指数（现况）", category: "景气调查", frequency: "月" },
  { id: "CP", label: "企业税后利润（NIPA，十亿美元，SAAR）", category: "国民经济核算", frequency: "季度" },
  { id: "A053RC1Q027SBEA", label: "企业税前利润（NIPA，十亿美元，SAAR）", category: "国民经济核算", frequency: "季度" },
  { id: "STLFSI4", label: "圣路易斯联储金融压力指数", category: "银行与货币", frequency: "周" },
] as const;

type WorldBankIndicatorDef = {
  id: string;
  label: string;
  category: string;
  frequency: UnifiedCatalogFrequency;
};

const WORLD_BANK_INDICATORS: readonly WorldBankIndicatorDef[] = [
  { id: "NY.GDP.MKTP.KD.ZG", label: "GDP 增速（年 %）", category: "国民经济核算", frequency: "年" },
  { id: "NY.GDP.PCAP.KD.ZG", label: "人均 GDP 增速（年 %）", category: "国民经济核算", frequency: "年" },
  { id: "NV.IND.TOTL.ZS", label: "工业（含建筑业）增加值占 GDP（%）", category: "工业", frequency: "年" },
  { id: "FP.CPI.TOTL.ZG", label: "CPI 通胀（年 %）", category: "价格指数", frequency: "年" },
  { id: "SL.UEM.TOTL.ZS", label: "失业率（%）", category: "就业与工资", frequency: "年" },
  { id: "SL.TLF.CACT.ZS", label: "劳动参与率（%）", category: "就业与工资", frequency: "年" },
  { id: "FM.LBL.BMNY.GD.ZS", label: "广义货币占 GDP（%）", category: "银行与货币", frequency: "年" },
  { id: "FS.AST.DOMS.GD.ZS", label: "金融部门国内信贷占 GDP（%）", category: "银行与货币", frequency: "年" },
  { id: "FR.INR.RINR", label: "实际利率（%）", category: "利率与债券", frequency: "年" },
  { id: "CM.MKT.LCAP.GD.ZS", label: "股票市值占 GDP（%）", category: "证券市场", frequency: "年" },
  { id: "NE.TRD.GNFS.ZS", label: "贸易总额占 GDP（%）", category: "对外贸易及投资", frequency: "年" },
  { id: "BX.KLT.DINV.WD.GD.ZS", label: "FDI 净流入占 GDP（%）", category: "对外贸易及投资", frequency: "年" },
  { id: "NE.EXP.GNFS.ZS", label: "出口占 GDP（%）", category: "对外贸易及投资", frequency: "年" },
  { id: "NE.GDI.FTOT.ZS", label: "固定资本形成占 GDP（%）", category: "固定资产投资", frequency: "年" },
  { id: "GC.BAL.CASH.GD.ZS", label: "财政现金收支差额占 GDP（%）", category: "财政", frequency: "年" },
  { id: "GC.DOD.TOTL.GD.ZS", label: "中央政府债务总额占 GDP（%）", category: "财政", frequency: "年" },
  { id: "SP.POP.GROW", label: "人口增速（年 %）", category: "人口与资源", frequency: "年" },
  { id: "SP.DYN.LE00.IN", label: "预期寿命（岁）", category: "人口与资源", frequency: "年" },
] as const;

/** WDI indicator ids used by Phase 3 WB seed / catalog alias tombstones. */
export const WORLD_BANK_INDICATOR_IDS: readonly string[] = WORLD_BANK_INDICATORS.map((row) => row.id);

/** Phase 3：非美国家 × 18 世行指标（用于 bulk seed） */
export function listWorldBankSeedTargets(): {
  countryCode: string;
  indicatorId: string;
  label: string;
  category: string;
}[] {
  return MACRO_MAJOR_COUNTRIES.filter((c) => c.code !== "US").flatMap((c) =>
    WORLD_BANK_INDICATORS.map((ind) => ({
      countryCode: c.code,
      indicatorId: ind.id,
      label: ind.label,
      category: ind.category,
    })),
  );
}

const WORLD_BANK_LABEL_BY_ID = new Map(WORLD_BANK_INDICATORS.map((x) => [x.id, x.label]));
const FRED_LABEL_BY_ID = new Map(FRED_US_ITEMS.map((x) => [x.id, x.label]));

function buildCountryFromRows(
  country: CountryDef,
  rows: readonly (FredDef | WorldBankIndicatorDef)[],
  provider: UnifiedCatalogProvider,
): UnifiedCatalogCountry {
  const byCategory = new Map<string, UnifiedCatalogItem[]>();
  for (const row of rows) {
    const key =
      provider === "fred" ? `fred:${row.id}` : `wb:${country.code}:${row.id}`;
    let categoryName = row.category;
    if (country.code === "US" && provider === "fred") {
      const placement = resolveUsCatalogPlacement({
        key,
        label: row.label,
        legacyCategory: row.category,
        fredId: row.id,
      });
      if (placement.category !== "未分配") {
        categoryName = placement.category;
      }
    }
    const items = byCategory.get(categoryName) ?? [];
    items.push({
      key,
      label: row.label,
      frequency: row.frequency,
      provider,
      countryCode: country.code,
      categoryName,
    });
    byCategory.set(categoryName, items);
  }
  const categories = [...byCategory.entries()].map(([name, items]) => ({
    name,
    items: items.sort((a, b) => a.label.localeCompare(b.label, "zh-CN")),
  }));
  return {
    code: country.code,
    name: country.name,
    categories: categories.sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
  };
}

/** 世界银行指标保留原始国家代码于 key，目录展示则统一归入世界银行根节点。 */
function buildWorldBankCatalogDirectory(): UnifiedCatalogCountry {
  const directory = INDEPENDENT_SOURCE_DIRECTORIES.WORLD_BANK;
  const byCategory = new Map<string, UnifiedCatalogItem[]>();
  for (const country of MACRO_MAJOR_COUNTRIES.filter((candidate) => candidate.code !== "US")) {
    for (const indicator of WORLD_BANK_INDICATORS) {
      const items = byCategory.get(indicator.category) ?? [];
      items.push({
        key: `wb:${country.code}:${indicator.id}`,
        label: `${country.name} · ${indicator.label}`,
        frequency: indicator.frequency,
        provider: "wb",
        countryCode: directory.code,
        categoryName: indicator.category,
      });
      byCategory.set(indicator.category, items);
    }
  }
  return {
    code: directory.code,
    name: directory.name,
    categories: [...byCategory.entries()].map(([name, items]) => ({
      name,
      items: items.sort((a, b) => a.label.localeCompare(b.label, "zh-CN")),
    })),
  };
}

function buildCountries(): UnifiedCatalogCountry[] {
  // 世界银行指标不再按国家分散，而是归集到单独的来源目录。
  return [
    buildCountryFromRows(MACRO_MAJOR_COUNTRIES[0]!, FRED_US_ITEMS, "fred"),
    buildWorldBankCatalogDirectory(),
  ];
}

export function normalizeFrequency(v: string | null | undefined): UnifiedCatalogFrequency {
  const t = (v ?? "").trim().toLowerCase();
  if (/^(日|日频|每天|d|day|daily)$/.test(t)) return "日";
  if (/^(周|周频|w|week|weekly)$/.test(t)) return "周";
  if (/^(月|月频|m|month|monthly)$/.test(t)) return "月";
  // Instrument.freqLabel and scheduler seeds historically use both “季” and
  // “季度”. Falling through to the legacy default puts quarterly series in 月频 folders.
  if (/^(季|季度|季频|q|quarter|quarterly)$/.test(t)) return "季度";
  if (/^(年|年度|年频|a|y|year|yearly|annual)$/.test(t)) return "年";
  return "月";
}

async function loadMdsCatalog(): Promise<UnifiedCatalogCountry[]> {
  const rows = await prisma.instrument.findMany({
    where: {
      kind: InstrumentKind.MACRO_SERIES,
      // 注意：不含 sched_fred_*。那些是调度器为 FRED 序列落库的本地副本（每条 metadata
      // 都带 catalogKey: fred:<ID>，且 fred:<ID> 默认 db-first 读取同一仪器），只作数据缓存，
      // 不应作为独立目录项——否则会与静态 FRED 目录的友好条目（fred:<ID>）重复。
      // FRED 序列若需在目录出现，请加入 FRED_US_ITEMS（带友好中文名），而非从这里放行。
      // All non-FRED-cache macro instruments with country metadata belong in
      // the base catalog. Prefix allowlists silently leave later official
      // sources in “仅数据库 / 未分配”, so only exclude the FRED cache copies.
      NOT: { code: { startsWith: "sched_fred_" } },
    },
    orderBy: { name: "asc" },
    select: {
      code: true,
      name: true,
      nameEn: true,
      freqLabel: true,
      metadata: true,
      dataSubscription: { select: { sourceId: true, source: { select: { name: true } } } },
    },
  });
  const byCountry = new Map<string, Map<string, UnifiedCatalogItem[]>>();
  for (const row of rows) {
    if (row.code.startsWith("cot_mm_")) continue;
    const md = row.metadata && typeof row.metadata === "object"
      ? (row.metadata as Record<string, unknown>)
      : {};
    const countryCodeRaw = typeof md.countryCode === "string" ? md.countryCode : "";
    const sourceDirectory = independentSourceDirectory(
      row.dataSubscription?.sourceId,
      row.dataSubscription?.source.name,
    );
    const countryCode = (sourceDirectory?.code ?? countryCodeRaw).trim().toUpperCase();
    if (!countryCode) continue;
    const legacyCategory =
      typeof md.catalogCategory === "string" && md.catalogCategory.trim()
        ? md.catalogCategory.trim()
        : "偿债能力";
    const label =
      typeof md.displayName === "string" && md.displayName.trim()
        ? md.displayName.trim()
        : row.name;
    const catalogKey =
      typeof md.catalogKey === "string" && md.catalogKey.trim() ? md.catalogKey.trim() : "";
    const fredIdFromMd = catalogKey.startsWith("fred:")
      ? catalogKey.slice(5).split("::")[0]?.trim()
      : undefined;
    let categoryName = legacyCategory;
    if (countryCode === "US") {
      const placement = resolveUsCatalogPlacement({
        key: `mds:${row.code}`,
        label,
        legacyCategory,
        fredId: fredIdFromMd,
      });
      if (placement.category !== "未分配") {
        categoryName = placement.category;
      }
    }
    const countryMap = byCountry.get(countryCode) ?? new Map<string, UnifiedCatalogItem[]>();
    const categoryItems = countryMap.get(categoryName) ?? [];
    categoryItems.push({
      key: `mds:${row.code}`,
      label,
      ...(row.nameEn?.trim() ? { labelEn: row.nameEn.trim() } : {}),
      frequency: normalizeFrequency(row.freqLabel),
      provider: "mds",
      countryCode,
      categoryName,
    });
    countryMap.set(categoryName, categoryItems);
    byCountry.set(countryCode, countryMap);
  }

  const out: UnifiedCatalogCountry[] = [];
  for (const [countryCode, catMap] of byCountry.entries()) {
    out.push({
      code: countryCode,
      name: macroCountryName(countryCode),
      categories: [...catMap.entries()]
        .map(([name, items]) => ({
          name,
          items: items.sort((a, b) => a.label.localeCompare(b.label, "zh-CN")),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return out;
}

function mergeCountryCatalog(
  base: UnifiedCatalogCountry[],
  extra: UnifiedCatalogCountry[],
): UnifiedCatalogCountry[] {
  const map = new Map<string, UnifiedCatalogCountry>();
  for (const c of base) {
    map.set(c.code, {
      code: c.code,
      name: c.name,
      categories: c.categories.map((x) => ({
        name: x.name,
        items: [...x.items],
        subgroups: x.subgroups?.map((sg) => ({ name: sg.name, items: [...sg.items] })),
      })),
    });
  }
  for (const c of extra) {
    const exist = map.get(c.code);
    if (!exist) {
      map.set(c.code, c);
      continue;
    }
    const catMap = new Map<string, UnifiedCatalogGroup>(
      exist.categories.map((x) => [x.name, { name: x.name, items: [...x.items], subgroups: x.subgroups ? [...x.subgroups] : undefined }]),
    );
    for (const cat of c.categories) {
      const prev = catMap.get(cat.name);
      if (prev) {
        catMap.set(cat.name, mergeCatalogGroups(prev, cat));
      } else {
        catMap.set(cat.name, {
          name: cat.name,
          items: [...cat.items],
          subgroups: cat.subgroups ? [...cat.subgroups] : undefined,
        });
      }
    }
    exist.categories = [...catMap.values()]
      .map((g) => ({
        name: g.name,
        items: [...new Map(g.items.map((i) => [i.key, i])).values()].sort((a, b) =>
          a.label.localeCompare(b.label, "zh-CN"),
        ),
        subgroups: g.subgroups,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }
  return [...map.values()];
}

export const FRED_CATALOG_MACRO_MAX = 30;

type CatalogCache = {
  countries: UnifiedCatalogCountry[];
  allowlist: Set<string>;
  /** 不在目录树中但仍需展示标签的键（待完善草稿等） */
  labelExtras: Record<string, string>;
  builtAt: number;
  layoutUpdatedAt: number | null;
};

/** 用户搜索晋升完成的指标 → 注入正式目录树 */
async function loadPromotedSearchCatalog(): Promise<UnifiedCatalogCountry[]> {
  const rows = await prisma.instrument.findMany({
    where: {
      kind: InstrumentKind.MACRO_SERIES,
      metadata: { path: ["onboardingStatus"], equals: ONBOARDING_STATUS_COMPLETE },
    },
    select: {
      code: true,
      name: true,
      nameEn: true,
      freqLabel: true,
      fredSeriesId: true,
      metadata: true,
    },
  });

  const byCountry = new Map<string, Map<string, UnifiedCatalogItem[]>>();
  for (const row of rows) {
    const md =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {};
    const catalogKey =
      typeof md.catalogKey === "string" && md.catalogKey.trim()
        ? md.catalogKey.trim()
        : row.fredSeriesId
          ? fredCatalogKey(row.fredSeriesId)
          : `mds:${row.code}`;
    const countryCode = (
      typeof md.countryCode === "string" && md.countryCode.trim()
        ? md.countryCode
        : "US"
    )
      .trim()
      .toUpperCase();
    const categoryName =
      typeof md.catalogCategory === "string" && md.catalogCategory.trim()
        ? md.catalogCategory.trim()
        : "未分配";
    const label =
      typeof md.displayName === "string" && md.displayName.trim()
        ? md.displayName.trim()
        : row.name;
    const provider: UnifiedCatalogProvider = catalogKey.startsWith("fred:")
      ? "fred"
      : catalogKey.startsWith("wb:")
        ? "wb"
        : "mds";
    const countryMap = byCountry.get(countryCode) ?? new Map<string, UnifiedCatalogItem[]>();
    const items = countryMap.get(categoryName) ?? [];
    items.push({
      key: catalogKey,
      label,
      ...(row.nameEn?.trim() ? { labelEn: row.nameEn.trim() } : {}),
      frequency: normalizeFrequency(row.freqLabel),
      provider,
      countryCode,
      categoryName,
    });
    countryMap.set(categoryName, items);
    byCountry.set(countryCode, countryMap);
  }

  const out: UnifiedCatalogCountry[] = [];
  for (const [code, catMap] of byCountry) {
    out.push({
      code,
      name: macroCountryName(code),
      categories: [...catMap.entries()]
        .map(([name, items]) => ({
          name,
          items: [...new Map(items.map((i) => [i.key, i])).values()].sort((a, b) =>
            a.label.localeCompare(b.label, "zh-CN"),
          ),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    });
  }
  return out;
}

/** 待完善草稿：仅 allowlist + 标签，不进目录树 */
async function loadPendingSearchAllowlist(): Promise<{
  keys: string[];
  labels: Record<string, string>;
}> {
  const rows = await prisma.instrument.findMany({
    where: {
      kind: InstrumentKind.MACRO_SERIES,
      metadata: { path: ["onboardingStatus"], equals: ONBOARDING_STATUS_PENDING },
    },
    select: {
      code: true,
      name: true,
      fredSeriesId: true,
      metadata: true,
    },
  });
  const keys: string[] = [];
  const labels: Record<string, string> = {};
  for (const row of rows) {
    if (readOnboardingStatus(row.metadata) !== ONBOARDING_STATUS_PENDING) continue;
    const md =
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {};
    const catalogKey =
      typeof md.catalogKey === "string" && md.catalogKey.trim()
        ? md.catalogKey.trim()
        : row.fredSeriesId
          ? fredCatalogKey(row.fredSeriesId)
          : `mds:${row.code}`;
    const label =
      typeof md.displayName === "string" && md.displayName.trim()
        ? md.displayName.trim()
        : row.name;
    keys.push(catalogKey);
    labels[catalogKey] = label;
  }
  return { keys, labels };
}

let catalogCache: CatalogCache | null = null;

export function fredDisplayLabel(id: string): string {
  return FRED_LABEL_BY_ID.get(id.toUpperCase()) ?? id;
}

export function worldBankIndicatorLabel(indicatorId: string): string {
  return WORLD_BANK_LABEL_BY_ID.get(indicatorId) ?? indicatorId;
}

export function macroCountryName(countryCode: string): string {
  const code = countryCode.toUpperCase();
  return (
    COUNTRY_NAME_BY_CODE.get(code) ??
    INDEPENDENT_SOURCE_DIRECTORY_BY_CODE.get(code) ??
    code
  );
}

export async function buildBaseCatalogCountries(): Promise<UnifiedCatalogCountry[]> {
  const staticCountries = buildCountries();
  const mdsCountries = await loadMdsCatalog();
  const withMds = mergeCountryCatalog(staticCountries, mdsCountries);
  const withCot = mergeCountryCatalog(withMds, [buildCotCatalogCountry()]);
  const promoted = await loadPromotedSearchCatalog();
  const withPromoted = mergeCountryCatalog(withCot, promoted);
  const excluded = await loadExcludedCatalogKeys(prisma);
  const withoutDeleted = withPromoted.map((country) => ({
    ...country,
    categories: country.categories
      .map((category) => ({
        ...category,
        items: category.items.filter((item) => !excluded.has(item.key)),
        subgroups: category.subgroups
          ?.map((subgroup) => ({
            ...subgroup,
            items: subgroup.items.filter((item) => !excluded.has(item.key)),
          }))
          .filter((subgroup) => subgroup.items.length > 0),
      }))
      .filter((category) => category.items.length > 0 || (category.subgroups?.length ?? 0) > 0),
  }));
  return withoutDeleted.map((country) => consolidatePriceIndexCpi(country));
}

const LAYOUT_CHECK_TTL_MS = 30_000;
let layoutCheckedAt = 0;
let catalogBuildInFlight: Promise<CatalogCache> | null = null;

export async function getFredCatalogCached(): Promise<CatalogCache> {
  const now = Date.now();
  // 热路径 30s 内直接复用内存缓存，省掉每次 /api/data/macro 请求的 DB RTT
  if (
    catalogCache &&
    now - catalogCache.builtAt < CACHE_TTL_MS &&
    now - layoutCheckedAt < LAYOUT_CHECK_TTL_MS
  ) {
    return catalogCache;
  }

  // 超过 30s 检查一次 DB 布局时间戳，使常驻 Web 进程无需重启即可感知 data:rebuild 变更
  const layoutRow = await prisma.macroCatalogLayout.findUnique({
    where: { id: "default" },
    select: { updatedAt: true },
  });
  const layoutUpdatedAt = layoutRow?.updatedAt.getTime() ?? null;
  layoutCheckedAt = Date.now();

  if (
    catalogCache &&
    layoutCheckedAt - catalogCache.builtAt < CACHE_TTL_MS &&
    catalogCache.layoutUpdatedAt === layoutUpdatedAt
  ) {
    return catalogCache;
  }

  // Single-flight：并发冷启动或布局更新瞬间合并为单次目录重建，防 DB 尖刺
  if (catalogBuildInFlight) return catalogBuildInFlight;

  catalogBuildInFlight = (async () => {
    const baseCountries = await buildBaseCatalogCountries();
    const layout = await loadMacroCatalogLayout();
    const laidOut = layout ? applyCatalogLayout(baseCountries, layout) : baseCountries;
    // 收尾：美国 CPI 统一「同比」呈现 + 合并为单一 CPI 子层。必须在布局之后，
    // 否则存量布局按原始基键匹配不到 ::yoy 变体。
    const countries = presentUsCpiAsYoy(laidOut);
    const allowlist = new Set<string>();
    const addToAllowlist = (key: string) => {
      allowlist.add(key);
      // 目录若以变体形态（如 fred:CPIAUCSL::yoy）呈现，仍要放行其原始基键
      // fred:CPIAUCSL，否则请求原始指数（分项环比表、模板 ::mom 等）会被拦截。
      const base = fredCatalogBaseKey(key);
      if (base !== key) allowlist.add(base);
    };
    for (const country of countries) {
      for (const category of country.categories) {
        for (const item of category.items) {
          addToAllowlist(item.key);
        }
        for (const sg of category.subgroups ?? []) {
          for (const item of sg.items) {
            addToAllowlist(item.key);
          }
        }
      }
    }
    const pending = await loadPendingSearchAllowlist();
    for (const key of pending.keys) addToAllowlist(key);
    const builtAt = Date.now();
    catalogCache = {
      countries,
      allowlist,
      labelExtras: pending.labels,
      builtAt,
      layoutUpdatedAt,
    };
    layoutCheckedAt = builtAt;
    return catalogCache;
  })().finally(() => {
    catalogBuildInFlight = null;
  });

  return catalogBuildInFlight;
}

export function clearFredCatalogCache(): void {
  catalogCache = null;
  layoutCheckedAt = 0;
  catalogBuildInFlight = null;
}

export function fredCatalogBaseKey(key: string): string {
  if (!key.startsWith("fred:")) return key;
  const rest = key.slice(5);
  const base = rest.split("::")[0]?.trim();
  return base ? `fred:${base}` : key;
}

/** `fred:CPIAUCSL` / `fred:CPIAUCSL::yoy` → `sched_fred_CPIAUCSL` */
export function fredInstrumentCodeFromKey(key: string): string | null {
  if (!key.startsWith("fred:")) return null;
  const rest = key.slice(5);
  const fredId = rest.split("::")[0]?.trim().toUpperCase();
  return fredId ? `sched_fred_${fredId}` : null;
}

export function unifiedKeyInAllowlist(key: string, allowlist: Set<string>): boolean {
  if (allowlist.has(key)) return true;
  if (key.startsWith("fred:")) return allowlist.has(fredCatalogBaseKey(key));
  if (key.startsWith("mds:") && key.includes("::")) {
    return allowlist.has(key.split("::")[0]!);
  }
  return false;
}

export function parseUnifiedSeriesQueryWithAllowlist(
  raw: string | null,
  allowlist: Set<string>,
): string[] {
  const trimmed = raw?.trim() ?? "";
  const fallback = ["fred:GDPC1", "fred:CPIAUCSL", "fred:UNRATE"].filter((k) =>
    allowlist.has(k),
  );
  const defaultKeys =
    fallback.length > 0
      ? fallback
      : [...allowlist].slice(0, 3).sort((a, b) => a.localeCompare(b));

  if (!trimmed) return defaultKeys.length > 0 ? defaultKeys : ["fred:GDPC1"];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of trimmed.split(",")) {
    const k = part.trim();
    if (!k || !unifiedKeyInAllowlist(k, allowlist) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= FRED_CATALOG_MACRO_MAX) break;
  }

  return out.length > 0 ? out : defaultKeys;
}

export function serializeUnifiedKeysForAllowlist(
  keys: Iterable<string>,
  allowlist: Set<string>,
): string {
  return [
    ...new Set(
      [...keys]
        .map((k) => k.trim())
        .filter((k) => unifiedKeyInAllowlist(k, allowlist) || k.startsWith("mds:")),
    ),
  ]
    .slice(0, FRED_CATALOG_MACRO_MAX)
    .join(",");
}
