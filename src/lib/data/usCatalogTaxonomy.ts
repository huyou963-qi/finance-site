import { US_MONEY_CREDIT_SERIES } from "./scheduler/usMoneyCreditCatalog";
import { CP_FRED_IDS } from "./scheduler/usFinancing/catalog";
/**
 * 美国宏观指标目录 — 权威分类（大类 + 子类）
 * 用于 fredCatalog、MDS metadata、MacroCatalogLayout 重建。
 */
export const US_CATALOG_TOP_LEVEL = [
  "国民经济",
  "通胀与价格",
  "劳动力市场",
  "货币政策与流动性",
  "利率与信用市场",
  "金融条件与银行",
  "财政与公共债务",
  "地产与建筑",
  "对外与汇率",
] as const;

export type UsCatalogTopLevel = (typeof US_CATALOG_TOP_LEVEL)[number];

export type UsCatalogPlacement = {
  category: UsCatalogTopLevel | "未分配";
  subgroup: string | null;
};

/** 各大类下的子类顺序（布局重建用） */
export const US_CATALOG_SUBGROUPS: Record<UsCatalogTopLevel, readonly string[]> = {
  国民经济: ["核算", "工业", "消费与国内需求", "景气综合", "物流与出行"],
  通胀与价格: ["CPI", "PCE与PPI", "二手车批发价格", "通胀预期与能源", "黄金与贵金属"],
  劳动力市场: ["失业率与参与", "就业与工资", "JOLTS", "周度申领", "就业结构"],
  货币政策与流动性: ["政策利率", "货币供应量", "基础货币与准备金", "联储资产负债表", "财政部账户与货币市场"],
  利率与信用市场: ["国债收益率", "利差与期限结构", "TIPS", "信用利差", "市场情绪", "股权风险溢价", "公司债市场", "商业票据发行与余额", "美股风格因子", "美股市场广度"],
  金融条件与银行: ["金融条件指数", "银行信贷", "银行存款", "资产质量", "居民流动性资产", "居民资产负债与偿债", "居民消费信贷"],
  财政与公共债务: [
    "MTS现金流量",
    "财政收入结构", "财政支出结构", "赤字融资衔接",
    "债务持有人", "债务券种结构", "国债发行与偿还", "债务利息成本",
    "国债逐券明细", "国债拍卖明细",
    "融资与现金",
    "债务存量",
    "可持续性比率",
    "结构占比",
    "政府支出核算",
  ],
  地产与建筑: ["开工与销售", "建筑商景气", "抵押利率", "房价与可负担性", "住房拖欠"],
  对外与汇率: [
    "贸易",
    "贸易商品：出口·食品与饮料", "贸易商品：出口·工业原料·能源", "贸易商品：出口·工业原料·其他", "贸易商品：出口·资本品", "贸易商品：出口·汽车及零件", "贸易商品：出口·消费品", "贸易商品：出口·其他商品",
    "贸易商品：进口·食品与饮料", "贸易商品：进口·工业原料·能源", "贸易商品：进口·工业原料·其他", "贸易商品：进口·资本品", "贸易商品：进口·汽车及零件", "贸易商品：进口·消费品", "贸易商品：进口·其他商品",
    "贸易伙伴：季调出口", "贸易伙伴：季调进口",
    "贸易伙伴：未季调出口·北美", "贸易伙伴：未季调出口·中美与加勒比", "贸易伙伴：未季调出口·南美", "贸易伙伴：未季调出口·欧洲·北西", "贸易伙伴：未季调出口·欧洲·南东", "贸易伙伴：未季调出口·亚洲", "贸易伙伴：未季调出口·大洋洲", "贸易伙伴：未季调出口·非洲·北西", "贸易伙伴：未季调出口·非洲·其他",
    "贸易伙伴：未季调进口·北美", "贸易伙伴：未季调进口·中美与加勒比", "贸易伙伴：未季调进口·南美", "贸易伙伴：未季调进口·欧洲·北西", "贸易伙伴：未季调进口·欧洲·南东", "贸易伙伴：未季调进口·亚洲", "贸易伙伴：未季调进口·大洋洲", "贸易伙伴：未季调进口·非洲·北西", "贸易伙伴：未季调进口·非洲·其他",
    "汇率",
    "国际收支总表",
    "经常账户贷方",
    "经常账户借方",
    "金融账户资产",
    "金融账户负债",
    "国际投资头寸",
    "商品期货持仓",
    "海外PMI",
  ],
};

const FRED_CPI = new Set(
  [
    "CPIAUCSL",
    "CPILFESL",
    "CPIENGSL",
    "CPIFABSL",
    "CUSR0000SAH1",
    "CUSR0000SEHA",
    "CUSR0000SEHC",
    "CUSR0000SACL1E",
    "CUSR0000SASLE",
    "CUSR0000SETA01",
    "CUSR0000SETA02",
    "CPIMEDSL",
  ].map((x) => x.toUpperCase()),
);

const FRED_PCE_PPI = new Set([
  "PCEPI", "PCEPILFE", "PPIFIS", "WPSFD49116", "PPIDGS", "PPIDFS", "PPIDES", "WPSFD413",
  "PPIDSS", "PPITSS", "PPIAWS", "PPITWS", "PPIFID", "WPUFD49116", "PPIFDG", "PPIFDF",
  "PPIFDE", "WPUFD413", "PPIFDS", "PPIDTS", "PPITAW", "PPITTW", "WPUSI012011", "WPU0811",
]);
const FRED_INFLATION_EXPECT_ENERGY = new Set([
  "T5YIE",
  "T10YIE",
  "T5YIFR",
  "DCOILWTICO",
  "DCOILBRENTEU",
  "DDFUELNYH",
  "DGASNYH",
  "DGASUSGULF",
  "GASDESLSW",
  "GASDESW",
  // EIA 能源价格（eiaEnergyPricesFredSeedCatalog.ts）：CPI 能源分项的高频代理
  "GASREGW",
  "GASALLW",
  "DHHNGSP",
  "DJFUELUSGULF",
  "DHOILNYH",
]);

const FRED_NATIONAL_ACCOUNTS = new Set([
  "GDPC1",
  "GDP",
  "A191RL1Q225SBEA",
  "PNFIC1",
  "PRFIC1",
]);
const FRED_INDUSTRIAL = new Set([
  "INDPRO",
  "IPMAN",
  "DGORDER",
  "ADXTNO",
  "NEWORDER",
  "AMDMUO",
  "AMTMTI",
  "MCUMFN",
]);
const FRED_CONSUMPTION = new Set([
  "RSAFS", "RSXFS", "PCE", "PCEDG", "PCEND", "PCES", "PCEC96", "PCEDGC96", "PCESC96", "PSAVERT", "DSPIC96",
  "MEHOINUSA646N", "MEHOINUSA672N",
  // Existing Census retail seed. Exact identities avoid the word "trade"
  // incorrectly routing retail sales to the external-trade directory.
  "RSFSXMV", "MARTSSM44Z72USS", "MARTSSM44W72USS", "RSMVPD", "RSFHFS", "RSEAS", "RSBMGESD",
  "RSDBS", "RSHPCS", "RSGASS", "RSCCAS", "RSSGHBMS", "RSGMS", "RSMSR", "RSNSR", "RSFSDP", "RSGCS", "RSAOMV",
  "BUSINV", "ISRATIO", "MNFCTRIRSA",
]);
const FRED_SENTIMENT = new Set(["UMCSENT", "CFNAI", "WEI", "USREC"]);

const FRED_LABOR_UNEMP = new Set([
  "UNRATE",
  "U6RATE",
  "CIVPART",
  "LNS11300060",
  "EMRATIO",
  "UNEMPLOY",
  "UEMPMEAN",
]);
const FRED_LABOR_PAYROLL = new Set([
  "PAYEMS",
  "ADPMNUSNERSA",
  "CES0500000003",
  "AHETPI",
  "AWHNONAG",
]);
const FRED_LABOR_JOLTS = new Set(["JTSJOR", "JTSQUR", "JTSHIR", "JTSJOL"]);
const FRED_LABOR_CLAIMS = new Set(["ICSA", "CCSA"]);
const FRED_LABOR_STRUCTURE = new Set(["USPRIV", "USGOVT", "MANEMP"]);

const FRED_POLICY_RATES = new Set([
  "EFFR",
  "FEDFUNDS",
  "DFEDTARU",
  "SOFR",
  "IORB",
  "RRPONTSYAWARD",
  "SRFTSYD",
]);
const FRED_FED_BS = new Set(["WALCL", "WRESBAL", "TREAST", "WLRRAL", "WSHOMCB"]);
const FRED_MONEY_MARKET = new Set(["WTREGEN", "RRPONTSYD"]);
const FRED_REPO_OPERATIONS = new Set([
  "RPONTTLD",
  "RPONTSYD",
  "RPONAGYD",
  "RPONMBSD",
  "RPONTSYSAD",
]);

const FRED_TREASURY_YIELDS = new Set(["GS2", "GS10", "DGS2", "DGS10"]);
const FRED_SPREADS = new Set(["T10Y2Y", "T10Y3M"]);
const FRED_TIPS = new Set(["DFII10"]);
const FRED_CREDIT_SPREADS = new Set(["BAMLH0A0HYM2", "BAMLC0A0CM"]);
const FRED_MARKET_SENTIMENT = new Set(["VIXCLS", "VXVCLS"]);

const FRED_FINANCIAL_CONDITIONS = new Set(["NFCI", "ANFCI"]);
const FRED_BANK_CREDIT = new Set(["BUSLOANS", "DRTSCILM", "DRTSSP", "SUBLPDRCSC"]);
const FRED_ASSET_QUALITY = new Set(["DRCCLACBS", "DRBLACBS"]);

const FRED_FISCAL_MTS_PROXY = new Set(["FYFSGDA188S", "MTSDS133FMS"]);
const FRED_DEBT_STOCK = new Set(["GFDEBTN", "FYGFDPUN"]);
const FRED_FISCAL_RATIOS = new Set([
  "GFDEGDQ188S",
  "GFDGDPA188S",
  "FYGFGDQ188S",
  "FYFRGDA188S",
  "FYONGDA188S",
  "FYOIGDA188S",
]);
const FRED_GOV_SPENDING = new Set(["GCEC1", "FGCEC1", "A091RC1Q027SBEA"]);

const FRED_HOUSING_SUPPLY = new Set([
  "HOUST",
  "PERMIT",
  "HOUST1F",
  "COMPUTSA",
  "HSN1F",
  "MSACSR",
  "EXHOSLUSM495S",
  "HOSSUPUSM673N",
  "HOSINVUSM495N",
  "ACTLISCOUUS",
  "MEDDAYONMARUS",
  "PRIREDCOUUS",
]);
const FRED_HOUSING_MORTGAGE = new Set(["MORTGAGE30US", "MORTGAGE15US"]);
const FRED_HOUSING_PRICE = new Set([
  "CSUSHPINSA",
  "HPIPONM226S",
  "USSTHPI",
  "RHORUSQ156N",
  "MSPUS",
  "MSPNHSUS",
  "HOSMEDUSM052N",
  "FIXHAI",
]);

const FRED_TRADE = new Set([
  "EXPGSC1",
  "IMPGSC1",
  "BOPGSTB",
  "BOPTEXP",
  "BOPTIMP",
  "IEABC",
  "IIPUSNETIQ",
  "IQ",
  "IR",
  "W369RG3Q066SBEA",
]);
const FRED_FX = new Set([
  "DTWEXBGS",
  "DTWEXAFEGS",
  "DTWEXEMEGS",
  "DEXUSEU",
  "DEXJPUS",
]);

function p(category: UsCatalogTopLevel, subgroup: string | null): UsCatalogPlacement {
  return { category, subgroup };
}

export function fredIdFromCatalogKey(key: string): string | null {
  if (key.startsWith("fred:")) {
    const id = key.slice(5).split("::")[0]?.trim().toUpperCase();
    return id || null;
  }
  if (key.startsWith("mds:sched_fred_")) {
    return key.slice("mds:sched_fred_".length).toUpperCase();
  }
  return null;
}

export function mdsCodeFromCatalogKey(key: string): string | null {
  if (!key.startsWith("mds:")) return null;
  return key.slice(4);
}

/** 货运：Cass 货运指数 + BTS 铁路货运（车皮 / 联运），见 cassFreightIndexFredSeedCatalog.ts */
const FRED_LOGISTICS = new Set([
  "FRGSHPUSM649NCIS",
  "FRGEXPUSM649NCIS",
  "RAILFRTCARLOADSD11",
  "RAILFRTINTERMODALD11",
  "TSIFRGHT",
  "TRUCKD11",
]);

function placementFromFredId(fredId: string): UsCatalogPlacement | null {
  if (["BOGZ1FL193020005Q", "BOGZ1FL193030205Q", "BOGZ1FL193034005Q"].includes(fredId)) return p("金融条件与银行", "居民流动性资产");
  if (fredId.startsWith("RCCCBACTIVEUTILPCT")) return p("金融条件与银行", "居民消费信贷");
  const money = US_MONEY_CREDIT_SERIES.find(r => r.fredId === fredId.toUpperCase());
  if (money) return p(money.category as UsCatalogTopLevel, money.group);
  const id = fredId.toUpperCase();
  if (id === "TNWBSHNO" || id === "TDSP") return p("金融条件与银行", "居民资产负债与偿债");
  if (id === "TOTALSL" || id === "REVOLSL") return p("金融条件与银行", "居民消费信贷");
  if (id === "CORCCACBS") return p("金融条件与银行", "资产质量");
  if (CP_FRED_IDS.has(id)) return p("利率与信用市场", "商业票据发行与余额");
  if (FRED_LOGISTICS.has(id)) return p("国民经济", "物流与出行");
  if (FRED_CPI.has(id)) return p("通胀与价格", "CPI");
  // CUSR0000 = CPI-U 季调分项，CUUR0000 = CPI-U 未季调分项
  if (id.startsWith("CUSR0000") || id.startsWith("CUUR0000") || id.startsWith("CPIL")) {
    return p("通胀与价格", "CPI");
  }
  if (FRED_PCE_PPI.has(id)) return p("通胀与价格", "PCE与PPI");
  if (FRED_INFLATION_EXPECT_ENERGY.has(id)) return p("通胀与价格", "通胀预期与能源");
  if (FRED_NATIONAL_ACCOUNTS.has(id)) return p("国民经济", "核算");
  if (FRED_INDUSTRIAL.has(id)) return p("国民经济", "工业");
  if (FRED_CONSUMPTION.has(id)) return p("国民经济", "消费与国内需求");
  if (FRED_SENTIMENT.has(id)) return p("国民经济", "景气综合");
  if (FRED_LABOR_UNEMP.has(id)) return p("劳动力市场", "失业率与参与");
  if (FRED_LABOR_PAYROLL.has(id)) return p("劳动力市场", "就业与工资");
  if (FRED_LABOR_JOLTS.has(id)) return p("劳动力市场", "JOLTS");
  if (FRED_LABOR_CLAIMS.has(id)) return p("劳动力市场", "周度申领");
  if (FRED_LABOR_STRUCTURE.has(id)) return p("劳动力市场", "就业结构");
  if (FRED_POLICY_RATES.has(id)) return p("货币政策与流动性", "政策利率");
  if (FRED_FED_BS.has(id)) return p("货币政策与流动性", "联储资产负债表");
  if (FRED_REPO_OPERATIONS.has(id)) return p("货币政策与流动性", "财政部账户与货币市场");
  if (FRED_MONEY_MARKET.has(id)) return p("货币政策与流动性", "财政部账户与货币市场");
  if (FRED_TREASURY_YIELDS.has(id)) return p("利率与信用市场", "国债收益率");
  if (FRED_SPREADS.has(id)) return p("利率与信用市场", "利差与期限结构");
  if (FRED_TIPS.has(id)) return p("利率与信用市场", "TIPS");
  if (FRED_CREDIT_SPREADS.has(id)) return p("利率与信用市场", "信用利差");
  if (FRED_MARKET_SENTIMENT.has(id)) return p("利率与信用市场", "市场情绪");
  if (id === "CBLBSNNCB" || id === "NCBCBLQ027S") return p("利率与信用市场", "公司债市场");
  if (FRED_FINANCIAL_CONDITIONS.has(id)) return p("金融条件与银行", "金融条件指数");
  if (FRED_BANK_CREDIT.has(id)) return p("金融条件与银行", "银行信贷");
  if (FRED_ASSET_QUALITY.has(id)) return p("金融条件与银行", "资产质量");
  if (["FDHBFRBN", "FDHBFIN", "FDHBPIN"].includes(id)) return p("财政与公共债务", "债务持有人");
  if (FRED_FISCAL_MTS_PROXY.has(id)) return p("财政与公共债务", "可持续性比率");
  if (FRED_DEBT_STOCK.has(id)) return p("财政与公共债务", "债务存量");
  if (FRED_FISCAL_RATIOS.has(id)) return p("财政与公共债务", "可持续性比率");
  if (FRED_GOV_SPENDING.has(id)) return p("财政与公共债务", "政府支出核算");
  if (id === "FGRECPT" || id === "FGEXPND") return p("财政与公共债务", "政府支出核算");
  if (id === "GPDIC1") return p("国民经济", "核算");
  if (FRED_HOUSING_SUPPLY.has(id)) return p("地产与建筑", "开工与销售");
  if (FRED_HOUSING_MORTGAGE.has(id)) return p("地产与建筑", "抵押利率");
  if (FRED_HOUSING_PRICE.has(id)) return p("地产与建筑", "房价与可负担性");
  if (id === "DRSFRMACBS") return p("地产与建筑", "住房拖欠");
  // BEA 国际交易账户按账表结构拆分目录；各末端组均少于 48 条。
  if (id.startsWith("IEAA")) return p("对外与汇率", "金融账户资产");
  if (id.startsWith("IEAI")) return p("对外与汇率", "金融账户负债");
  if (id.startsWith("IEAX")) return p("对外与汇率", "经常账户贷方");
  if (id.startsWith("IEAM")) return p("对外与汇率", "经常账户借方");
  if (id.startsWith("IEA")) return p("对外与汇率", "国际收支总表");
  if (id.startsWith("IIP")) return p("对外与汇率", "国际投资头寸");
  if (FRED_TRADE.has(id)) return p("对外与汇率", "贸易");
  if (FRED_FX.has(id)) return p("对外与汇率", "汇率");
  return null;
}

function placementFromMdsCode(code: string): UsCatalogPlacement | null {
  if (code.startsWith("nyfed_hhdc_")) return p("金融条件与银行", "居民消费信贷");
  if (code.startsWith("ff_us_")) return p("利率与信用市场", "美股风格因子");
  if (code.startsWith("breadth_us_sp500_")) return p("利率与信用市场", "美股市场广度");
  if (code.startsWith("quant_regime_")) return p("国民经济", "景气综合");
  if (code.startsWith("treasury_mts_m09_rcpt_")) return p("财政与公共债务", "财政收入结构");
  if (code.startsWith("treasury_mts_m09_outlay_")) return p("财政与公共债务", "财政支出结构");
  if (code.startsWith("treasury_mts_m06_")) return p("财政与公共债务", "赤字融资衔接");
  if (code.startsWith("treasury_mspd_")) return p("财政与公共债务", "债务券种结构");
  if (code.startsWith("treasury_avg_rate_")) return p("财政与公共债务", "债务利息成本");
  if (/^treasury_dts_(issue|redeem)_/.test(code)) return p("财政与公共债务", "国债发行与偿还");
  if (code === "treasury_raw_mspd") return p("财政与公共债务", "国债逐券明细");
  if (code === "treasury_raw_auctions") return p("财政与公共债务", "国债拍卖明细");
  if (code.startsWith("treasury_debt_penny_") && code.endsWith("_daily")) return p("财政与公共债务", "债务存量");
  if (code.startsWith("treasury_mts_")) return p("财政与公共债务", "MTS现金流量");
  if (code.startsWith("treasury_dts_") || code.startsWith("treasury_debt_")) {
    return p("财政与公共债务", "融资与现金");
  }
  if (code.startsWith("fiscal_")) {
    if (
      code.includes("share") ||
      code === "fiscal_primary_deficit_gdp" ||
      code.endsWith("_yoy")
    ) {
      return p("财政与公共债务", "结构占比");
    }
    return p("财政与公共债务", "可持续性比率");
  }
  if (code.startsWith("ism_") || code.startsWith("ism_svc_")) {
    return p("国民经济", "景气综合");
  }
  // 黄金现货/期货标准序列（goldPrices/catalog.ts）
  if (code === "wgc_gold_price_usd" || code === "comex_gold_futures") {
    return p("通胀与价格", "黄金与贵金属");
  }
  // WTI/Brent/RBOB/ULSD 能源期货标准序列（oilPrices/catalog.ts）与 CME M1/M4 曲线结算价（cmeEnergyCurve/catalog.ts），与 FRED 能源现货同组
  if (
    code === "nymex_wti_futures" ||
    code === "ice_brent_futures" ||
    code === "nymex_rbob_futures" ||
    code === "nymex_ulsd_futures" ||
    code.startsWith("nymex_wti_cme_") ||
    code.startsWith("nymex_brent_cme_")
  ) {
    return p("通胀与价格", "通胀预期与能源");
  }
  if (code.startsWith("eia_wpsr_") || code === "eia_crude_prod_monthly") {
    return p("通胀与价格", "通胀预期与能源");
  }
  if (code.startsWith("goldov_")) {
    return p("利率与信用市场", "市场情绪");
  }
  if (code.startsWith("cot_mm_")) {
    return p("对外与汇率", "商品期货持仓");
  }
  if (code.startsWith("usov_")) {
    return p("利率与信用市场", "市场情绪");
  }
  if (code.startsWith("cboe_")) {
    return p("利率与信用市场", "市场情绪");
  }
  if (code.startsWith("finra_")) {
    return p("利率与信用市场", "市场情绪");
  }
  // IPO 首日涨幅/发行家数是经典的风险偏好与一级市场过热度指标，与 VIX、融资余额同组
  if (code.startsWith("ritter_us_ipo_")) {
    return p("利率与信用市场", "市场情绪");
  }
  if (code.startsWith("debtcap_")) {
    return p("财政与公共债务", "债务存量");
  }
  if (code.includes("gscpi")) {
    return p("国民经济", "景气综合");
  }
  if (code.includes("recession") || code.includes("nyfed")) {
    return p("国民经济", "景气综合");
  }
  if (code.startsWith("damodaran_")) {
    return p("利率与信用市场", "股权风险溢价");
  }
  // 标普500 市盈率（multpl 抓取）：股票估值/情绪类，与 VIX、融资余额同组
  if (code === "us_sp500_pe") {
    return p("利率与信用市场", "市场情绪");
  }
  // Zillow 观测租金指数（zillowZori/catalog.ts）：市场租金，与 Case-Shiller 同属市场价格口径
  if (code.startsWith("zillow_")) {
    return p("地产与建筑", "房价与可负担性");
  }
  // NAHB/Wells Fargo 住宅建筑商信心指数（usHousingOfficial/catalog.ts）
  if (code.startsWith("nahb_us_hmi_")) {
    return p("地产与建筑", "建筑商景气");
  }
  // FHFA NMDB 存量房贷加权平均利率与利率分桶占比（usHousingOfficial/catalog.ts）
  if (code.startsWith("fhfa_nmdb_us_")) {
    return p("地产与建筑", "抵押利率");
  }
  // HUD USHMC / NAR 成屋销售、成屋中位价与住房可负担性长历史（usHousingOfficial/catalog.ts）
  if (code.startsWith("hud_us_existing_home_sales_")) {
    return p("地产与建筑", "开工与销售");
  }
  if (code.startsWith("hud_us_existing_home_price_") || code.startsWith("hud_us_housing_affordability_")) {
    return p("地产与建筑", "房价与可负担性");
  }
  // NAR 待过户成屋销售（PHSI）与 MBA 抵押贷款申请指数（usHousingTe/catalog.ts）
  if (code.startsWith("te_us_pending_home_sales_")) {
    return p("地产与建筑", "开工与销售");
  }
  if (code.startsWith("te_us_mba_")) {
    return p("地产与建筑", "抵押利率");
  }
  if (code.startsWith("tsa_")) {
    return p("国民经济", "物流与出行");
  }
  // 海外制造业/服务业景气调查（S&P Global 编制，TE 抓取）——对美股外需传导信号，
  // 与美元指数/BOP 同属对外与汇率维度，非国内数据故不进 US_CATALOG 其余子类。
  if (
    code === "caixin_cn_mfg_pmi" ||
    code === "caixin_cn_svc_pmi" ||
    code === "caixin_cn_composite_pmi" ||
    code.startsWith("spgi_")
  ) {
    return p("对外与汇率", "海外PMI");
  }
  return null;
}

const LEGACY_CATEGORY_MAP: Record<string, UsCatalogPlacement> = {
  国民经济核算: p("国民经济", "核算"),
  工业: p("国民经济", "工业"),
  国内贸易与消费: p("国民经济", "消费与国内需求"),
  景气调查: p("国民经济", "景气综合"),
  综合: p("国民经济", "景气综合"),
  价格指数: p("通胀与价格", "CPI"),
  "CPI 综合": p("通胀与价格", "CPI"),
  "CPI 住房": p("通胀与价格", "CPI"),
  "CPI 核心商品": p("通胀与价格", "CPI"),
  "CPI 核心服务": p("通胀与价格", "CPI"),
  "CPI 分项": p("通胀与价格", "CPI"),
  通胀驱动因子: p("通胀与价格", "PCE与PPI"),
  就业与工资: p("劳动力市场", "就业与工资"),
  劳动力流动: p("劳动力市场", "JOLTS"),
  就业结构: p("劳动力市场", "就业结构"),
  领先与深度: p("劳动力市场", "周度申领"),
  银行与货币: p("货币政策与流动性", "联储资产负债表"),
  利率与债券: p("利率与信用市场", "国债收益率"),
  流动性: p("货币政策与流动性", "联储资产负债表"),
  货币政策: p("货币政策与流动性", "政策利率"),
  金融条件: p("金融条件与银行", "金融条件指数"),
  财政: p("财政与公共债务", "可持续性比率"),
  固定资产与地产: p("地产与建筑", "开工与销售"),
  固定资产投资: p("国民经济", "核算"),
  对外贸易与汇率: p("对外与汇率", "汇率"),
  对外贸易及投资: p("对外与汇率", "贸易"),
  CFTC数据: p("对外与汇率", "商品期货持仓"),
  证券市场: p("利率与信用市场", "市场情绪"),
  采购经理人指数: p("国民经济", "景气综合"),
  偿债能力: p("财政与公共债务", "债务存量"),
};

export function resolveUsCatalogPlacement(input: {
  key: string;
  label?: string;
  legacyCategory?: string;
  fredId?: string | null;
}): UsCatalogPlacement {
  const fredId =
    input.fredId?.trim().toUpperCase() ??
    fredIdFromCatalogKey(input.key) ??
    undefined;
  if (fredId) {
    const hit = placementFromFredId(fredId);
    if (hit) return hit;
  }

  const mdsCode = mdsCodeFromCatalogKey(input.key);
  if (mdsCode) {
    const hit = placementFromMdsCode(mdsCode);
    if (hit) return hit;
  }

  const legacy = input.legacyCategory?.trim();
  if (legacy && LEGACY_CATEGORY_MAP[legacy]) {
    return LEGACY_CATEGORY_MAP[legacy];
  }

  return { category: "未分配", subgroup: null };
}

/** Instrument.metadata.catalogCategory — 仅顶层大类 */
export function usMetadataCatalogCategory(input: {
  code?: string;
  fredId?: string | null;
  key?: string;
  label?: string;
  legacyCategory?: string;
}): string {
  const key =
    input.key ??
    (input.code ? `mds:${input.code}` : input.fredId ? `fred:${input.fredId}` : "");
  return resolveUsCatalogPlacement({
    key,
    label: input.label,
    legacyCategory: input.legacyCategory,
    fredId: input.fredId,
  }).category;
}
