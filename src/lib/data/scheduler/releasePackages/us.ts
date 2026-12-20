import { equivalentZ1FredId, PRIVATE_CREDIT_RULE, Z1_PACKAGE_ID, Z1_PRIVATE_CREDIT_SERIES } from "../usPrivateCreditCatalog";
import type { ReleasePackageDef } from "../releasePackageTypes";
import { H6_MONEY_IDS, H8_CORE_IDS } from "../usMoneyCreditCatalog";
import { CP_FRED_SERIES, CP_WEEKLY_PACKAGE, FINANCING_PROBE_HOURS } from "../usFinancing/catalog";
import { CPI_FRED_SERIES } from "../cpiFredSeedCatalog";
import { PPI_FRED_IDS } from "../ppiFredSeedCatalog";
import { US_BOP_INTERNATIONAL_TRANSACTIONS_FRED_IDS } from "../usBalanceOfPaymentsFredSeedCatalog";
import { MANHEIM_MUVVI_CODE, MANHEIM_MUVVI_PACKAGE_ID } from "../manheimMuvvi/catalog";
import { EIA_WPSR_PACKAGE_ID, EIA_WPSR_SERIES } from "../eiaWpsr/catalog";
import {
  EIA_PETROLEUM_MONTHLY_PACKAGE_ID,
  EIA_PETROLEUM_MONTHLY_SERIES,
} from "../eiaPetroleumMonthly/catalog";
import {
  CME_ENERGY_CURVE_PACKAGE_ID,
  CME_ENERGY_CURVE_SERIES,
  CME_ENERGY_CURVE_SOURCE,
} from "../cmeEnergyCurve/catalog";
import {
  BRENT_FUTURES_CODE,
  RBOB_FUTURES_CODE,
  ULSD_FUTURES_CODE,
  YAHOO_ENERGY_FUTURES_PACKAGE_ID,
} from "../oilPrices/catalog";
import { ZILLOW_ZORI_PROBE_HOURS } from "../zillowZori/catalog";
import {
  FHFA_NMDB_AGENCY_ID,
  FHFA_NMDB_PACKAGE_ID,
  FHFA_NMDB_PROBE_HOURS,
  FHFA_NMDB_SERIES,
  HUD_EHS_AGENCY_ID,
  HUD_EHS_PACKAGE_ID,
  HUD_EHS_PROBE_HOURS,
  HUD_EHS_SERIES,
  NAHB_HMI_AGENCY_ID,
  NAHB_HMI_PACKAGE_ID,
  NAHB_HMI_PROBE_HOURS,
  NAHB_HMI_SERIES,
} from "../usHousingOfficial/catalog";
import {
  MBA_APPS_PACKAGE_ID,
  MBA_APPS_TE_SERIES,
  NAR_PHSI_PACKAGE_ID,
  NAR_PHSI_TE_SERIES,
  US_MBA_AGENCY_ID,
  US_NAR_AGENCY_ID,
} from "../usHousingTe/catalog";
import { FISCAL_NATIVE_TREASURY, FISCAL_HOLDER_FRED } from "../usFiscalFoundation/catalog";
import { ecRule, fredIdsFromLabor, pkg, probePkg, usovCodesForFred } from "./helpers";

/**
 * BLS CPI 月报里的全部序列（季调 CUSR 前缀、未季调 CUUR 前缀与 CPILFENS、各聚合）。
 * 按 seed 行的发布来源判定而非 ID 前缀：前缀白名单曾两次漏掉非 CUSR 开头的
 * ID（CPIUFDSL、CPIAPPSL），导致新序列「日历未匹配」。
 */
const CPI_COMPONENT_FRED_IDS = CPI_FRED_SERIES.filter(
  (r) => r.sourceUpdateNote === "BLS CPI 月报",
).map((r) => r.fredId);

const EMPLOYMENT_FRED_IDS = fredIdsFromLabor(
  (id) =>
    id === "UNRATE" ||
    id === "U6RATE" ||
    id === "PAYEMS" ||
    id === "CIVPART" ||
    id === "LNS11300060" ||
    id === "CES0500000003" ||
    id === "UEMPMEAN" ||
    id === "AWHNONAG" ||
    id === "EMRATIO" ||
    id === "UNEMPLOY" ||
    id === "USPRIV" ||
    id === "USGOVT" ||
    id === "MANEMP" ||
    id === "AHETPI",
);

const JOLTS_FRED_IDS = ["JTSJOR", "JTSQUR", "JTSHIR", "JTSJOL"];

export const US_RELEASE_PACKAGES: readonly ReleasePackageDef[] = [
  pkg("us.bls.cpi", "美国 CPI", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 10,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "consumer price index",
        "cpi m/m",
        "cpi (mom)",
        "cpi (mm)",
        "cpi s.a",
        "cpi",
      ],
      excludeKeywords: ["core", "y/y", "yoy", "ppi", "wage"],
    },
    members: {
      fredSeriesIds: CPI_COMPONENT_FRED_IDS,
      instrumentCodes: usovCodesForFred("CPIAUCSL", "CPILFESL"),
    },
  }),
  pkg("us.bls.employment_situation", "美国就业形势报告", {
    labelEn: "Employment Situation",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 20,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "nonfarm payrolls",
        "non-farm payrolls",
        "non farm payrolls",
        "employment situation",
        "nfp",
      ],
      excludeKeywords: ["adp", "private payrolls only"],
    },
    members: {
      fredSeriesIds: EMPLOYMENT_FRED_IDS,
      instrumentCodes: usovCodesForFred("UNRATE", "PAYEMS"),
    },
  }),
  // ADP 全国就业报告：非农前两天（周三）发布；FRED release 194，日历由 FRED 发布日程驱动
  pkg("us.adp.ner", "ADP 全国就业报告", {
    labelEn: "ADP National Employment Report",
    granularity: "MONTHLY",
    sortOrder: 21,
    calendar: {
      countryCodes: ["US"],
      keywords: ["adp nonfarm employment change", "adp employment change", "adp national employment"],
      excludeKeywords: ["weekly", "4-week"],
    },
    members: { fredSeriesIds: ["ADPMNUSNERSA"] },
  }),
  pkg("us.bls.jolts", "美国 JOLTS", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 30,
    calendar: {
      countryCodes: ["US"],
      keywords: ["jolts", "job openings"],
      excludeKeywords: ["y/y", "yoy"],
    },
    members: {
      fredSeriesIds: JOLTS_FRED_IDS,
      instrumentCodePatterns: ["sched_fred_JTS"],
    },
  }),
  pkg("us.dol.weekly_claims", "美国周度初请失业金", {
    granularity: "WEEKLY",
    sortOrder: 40,
    calendar: {
      countryCodes: ["US"],
      keywords: ["initial jobless claims", "jobless claims"],
      excludeKeywords: ["continuing"],
    },
    members: {
      fredSeriesIds: ["ICSA"],
    },
  }),
  pkg("us.dol.continuing_claims", "美国续请失业金", {
    granularity: "WEEKLY",
    sortOrder: 41,
    calendar: {
      countryCodes: ["US"],
      keywords: ["continuing jobless claims", "jobless claims"],
      excludeKeywords: ["initial"],
    },
    members: {
      fredSeriesIds: ["CCSA"],
    },
  }),
  pkg("us.bea.pce", "美国 PCE", {
    granularity: "MONTHLY",
    sortOrder: 50,
    calendar: {
      countryCodes: ["US"],
      keywords: ["pce price index", "personal consumption expenditure"],
      excludeKeywords: ["core", "income", "spending"],
    },
    members: {
      fredSeriesIds: ["PCEPI", "PCEPILFE"],
      instrumentCodes: usovCodesForFred("PCEPI", "PCEPILFE"),
    },
  }),
  pkg("us.bls.ppi", "美国 PPI", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 60,
    calendar: {
      countryCodes: ["US"],
      keywords: ["ppi", "producer price index"],
      excludeKeywords: ["y/y", "yoy"],
    },
    members: {
      fredSeriesIds: PPI_FRED_IDS,
    },
  }),
  pkg("us.bea.gdp", "美国 GDP", {
    granularity: "QUARTERLY",
    sortOrder: 70,
    calendar: {
      countryCodes: ["US"],
      keywords: ["gdp", "gross domestic product", "advance gdp"],
      excludeKeywords: ["prelim", "final", "q/q", "annualized"],
    },
    members: {
      // GDP 季报同时发布实际最终销售（FINSLC1）、贸易条件指数与 NIPA 表 1.1.6 的固定投资分项
      fredSeriesIds: [
        "GDP",
        "GDPC1",
        "A191RL1Q225SBEA",
        "FINSLC1",
        "W369RG3Q066SBEA",
        "PRFIC1",
      ],
      instrumentCodes: usovCodesForFred("A191RL1Q225SBEA"),
    },
  }),
  pkg("us.bls.industrial_production", "美国工业生产", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 80,
    calendar: {
      countryCodes: ["US"],
      keywords: ["industrial production"],
      excludeKeywords: ["capacity"],
    },
    members: {
      // G.17 同日发布：总量 INDPRO + 制造业 NAICS IPMAN
      fredSeriesIds: ["INDPRO", "IPMAN"],
    },
  }),
  pkg("us.bls.retail_sales", "美国零售销售", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 90,
    calendar: {
      countryCodes: ["US"],
      keywords: ["retail sales"],
      excludeKeywords: ["core", "control"],
    },
    members: {
      // RSAFS=含餐饮总额；RSXFS=零售贸易（消费域，口径互补）；
      // 其余为 Census Advance MRTS by kind of business 分项 + 排除口径加总，同一份 Advance 报告同刻发布
      fredSeriesIds: [
        "RSAFS",
        "RSXFS",
        "RSFSXMV",
        "MARTSSM44Z72USS",
        "MARTSSM44W72USS",
        "RSMVPD",
        "RSAOMV",
        "RSFHFS",
        "RSEAS",
        "RSBMGESD",
        "RSDBS",
        "RSGCS",
        "RSHPCS",
        "RSGASS",
        "RSCCAS",
        "RSSGHBMS",
        "RSGMS",
        "RSMSR",
        "RSNSR",
        "RSFSDP",
      ],
    },
  }),
  pkg("us.bls.housing_starts", "美国新屋开工", {
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 100,
    calendar: {
      countryCodes: ["US"],
      keywords: ["housing starts", "building permits"],
      excludeKeywords: ["existing"],
    },
    members: {
      // Census「New Residential Construction」一次发布：开工/许可/完工同日历事件
      fredSeriesIds: ["HOUST", "PERMIT", "HOUST1F", "COMPUTSA"],
    },
  }),
  pkg("us.census.new_home_sales", "美国新屋销售", {
    labelEn: "New Residential Sales",
    granularity: "MONTHLY",
    sortOrder: 101,
    calendar: {
      countryCodes: ["US"],
      keywords: ["new home sales"],
      excludeKeywords: ["existing", "pending"],
    },
    // Census 新屋销售报告同时发布可售月数（MSACSR）与中位价（MSPNHSUS 月度 / MSPUS 季度）
    members: { fredSeriesIds: ["HSN1F", "MSACSR", "MSPNHSUS", "MSPUS"] },
  }),
  pkg("us.nar.existing_home_sales", "美国成屋销售", {
    labelEn: "Existing Home Sales",
    granularity: "MONTHLY",
    sortOrder: 102,
    calendar: {
      countryCodes: ["US"],
      keywords: ["existing home sales"],
      excludeKeywords: ["new", "pending"],
    },
    members: { fredSeriesIds: ["EXHOSLUSM495S", "HOSMEDUSM052N", "HOSSUPUSM673N", "HOSINVUSM495N"] },
  }),
  pkg(NAR_PHSI_PACKAGE_ID, "美国 NAR 待过户成屋销售（PHSI）", {
    labelEn: "NAR Pending Home Sales Index",
    agencyId: US_NAR_AGENCY_ID,
    granularity: "MONTHLY",
    sortOrder: 244,
    calendar: {
      countryCodes: ["US"],
      keywords: ["pending home sales"],
      excludeKeywords: ["existing", "new"],
    },
    members: { instrumentCodes: NAR_PHSI_TE_SERIES.map((r) => r.code) },
  }),
  pkg(MBA_APPS_PACKAGE_ID, "美国 MBA 抵押贷款申请指数", {
    labelEn: "MBA Weekly Mortgage Applications",
    agencyId: US_MBA_AGENCY_ID,
    granularity: "WEEKLY",
    sortOrder: 245,
    calendar: {
      countryCodes: ["US"],
      keywords: ["mba mortgage applications", "mortgage applications"],
      excludeKeywords: ["rate"],
    },
    members: { instrumentCodes: MBA_APPS_TE_SERIES.map((r) => r.code) },
  }),
  pkg("us.census.international_trade", "美国商品与服务国际贸易", {
    labelEn: "U.S. International Trade in Goods and Services",
    granularity: "MONTHLY",
    sortOrder: 103,
    calendar: {
      countryCodes: ["US"],
      // TE/Investing 常见标题含 balance of trade / trade balance；exclude goods 避开 Advance Goods
      keywords: ["balance of trade", "trade balance"],
      excludeKeywords: ["goods"],
    },
    members: { fredSeriesIds: ["BOPGSTB", "BOPTEXP", "BOPTIMP"], instrumentCodePatterns: ["census_us_trade_*"] },
  }),
  pkg("us.bls.import_export_prices", "美国进出口价格指数", {
    labelEn: "U.S. Import and Export Price Indexes",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 104,
    calendar: {
      countryCodes: ["US"],
      keywords: ["import prices", "export prices"],
      excludeKeywords: [],
    },
    members: { fredSeriesIds: ["IQ", "IR"] },
  }),
  pkg("us.fed.fomc", "美联储利率决议", {
    granularity: "MONTHLY",
    sortOrder: 110,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "fed interest rate",
        "fomc",
        "federal funds rate",
        "interest rate decision",
      ],
      excludeKeywords: ["minute", "speech", "testimony"],
    },
    members: {
      fredSeriesIds: ["FEDFUNDS", "DFEDTARU"],
      // EFFR 的 usov 列不放这里：FOMC 日历按美东 8:30 探测，而 EFFR 9:00 才发布，每天扑空晚一天
      instrumentCodes: usovCodesForFred("DFEDTARU"),
    },
  }),
  pkg("us.fed.h41", "美联储 H.4.1 资产负债表", {
    granularity: "WEEKLY",
    sortOrder: 120,
    calendar: {
      countryCodes: ["US"],
      keywords: ["fed balance sheet", "fed's balance sheet", "fed total assets"],
    },
    members: {
      fredSeriesIds: ["WALCL", "TREAST", "WRESBAL", "WLRRAL", "WTREGEN", "WSHOMCB"],
      instrumentCodes: usovCodesForFred("WALCL", "TREAST"),
    },
  }),
  pkg("us.ism.manufacturing", "美国 ISM 制造业 PMI", {
    granularity: "MONTHLY",
    sortOrder: 130,
    calendar: {
      countryCodes: ["US"],
      keywords: ["ism manufacturing pmi", "ism manufacturing index"],
      excludeKeywords: [
        "services",
        "non-manufacturing",
        "composite",
        "flash",
        "s&p",
        "global",
      ],
    },
    members: {
      fredSeriesIds: ["NAPM"],
      instrumentCodes: usovCodesForFred("NAPM"),
      instrumentCodePatterns: ["ism_us_ism_*"],
    },
  }),
  pkg("us.ism.services", "美国 ISM 服务业 PMI", {
    granularity: "MONTHLY",
    sortOrder: 131,
    calendar: {
      countryCodes: ["US"],
      keywords: [
        "ism services pmi",
        "non-manufacturing pmi",
        "non manufacturing pmi",
        "ism non manufacturing",
      ],
      excludeKeywords: ["ism manufacturing", "manufacturing index"],
    },
    members: {
      instrumentCodePatterns: ["ism_svc_us_svc_*"],
    },
  }),
  probePkg("us.umich.sentiment", "密歇根消费者信心（官方CSV）", {
    granularity: "MONTHLY",
    sortOrder: 140,
    intervalHours: 1,
    members: {
      fredSeriesIds: ["UMCSENT"],
    },
  }),
  pkg("us.case_shiller", "Case-Shiller 房价指数", {
    granularity: "MONTHLY",
    sortOrder: 150,
    calendar: {
      countryCodes: ["US"],
      keywords: ["case-shiller", "s&p/case-shiller", "home price"],
    },
    members: {
      fredSeriesIds: ["CSUSHPINSA"],
    },
  }),
  pkg("us.fhfa.hpi", "美国 FHFA 房价指数", {
    labelEn: "FHFA House Price Index",
    granularity: "MONTHLY",
    sortOrder: 151,
    calendar: {
      countryCodes: ["US"],
      keywords: ["fhfa house price", "house price index", "housing price index"],
      excludeKeywords: ["case-shiller"],
    },
    members: {
      fredSeriesIds: ["HPIPONM226S", "USSTHPI"],
    },
  }),
  pkg("us.fed.m2", "美国 H.6 货币供应量与准备金", {
    granularity: "MONTHLY",
    sortOrder: 160,
    calendar: {
      countryCodes: ["US"],
      keywords: ["m2 money supply"],
    },
    members: {
      fredSeriesIds: H6_MONEY_IDS,
    },
  }),

  // --- 以下为 probe_interval 型分组（无官方发布日历，按 FRED Release: 字段分组） ---
  probePkg("us.frb.h15_rates", "美国 H.15 精选利率", {
    labelEn: "H.15 Selected Interest Rates",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 200,
    members: { fredSeriesIds: ["DGS2", "DFII10", "DGS10"] },
  }),
  probePkg("us.frb.interest_rate_spreads", "美国利差（FRED 计算）", {
    labelEn: "Interest Rate Spreads",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 201,
    members: { fredSeriesIds: ["T5YIE", "T10YIE", "T5YIFR", "T10Y3M"] },
  }),
  // 行情接口（Yahoo）日频收盘价：COMEX 黄金期货标准序列
  probePkg("us.yahoo.comex_gold", "COMEX 黄金期货收盘价（行情接口）", {
    labelEn: "COMEX Gold Futures (Yahoo GC=F)",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 204,
    members: { instrumentCodes: ["comex_gold_futures"] },
  }),
  // 行情接口（Yahoo CL=F）：WTI 原油期货标准序列（高频判断输入，替代周更的 FRED DCOILWTICO）
  probePkg("us.yahoo.nymex_wti", "NYMEX WTI 原油期货收盘价（行情接口）", {
    labelEn: "NYMEX WTI Crude Oil Futures (Yahoo CL=F)",
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 205,
    members: { instrumentCodes: ["nymex_wti_futures"] },
  }),
  probePkg(YAHOO_ENERGY_FUTURES_PACKAGE_ID, "能源期货连续收盘价（Brent / RBOB / ULSD）", {
    labelEn: "Energy Futures Continuous Close (Yahoo BZ=F / RB=F / HO=F)",
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 206,
    members: { instrumentCodes: [BRENT_FUTURES_CODE, RBOB_FUTURES_CODE, ULSD_FUTURES_CODE] },
  }),
  probePkg(CME_ENERGY_CURVE_PACKAGE_ID, "CME 能源期货期限结构结算价（WTI / Brent M1 & M4）", {
    labelEn: "CME NYMEX Energy Futures Curve Final Settlements (WTI & Brent M1/M4)",
    agencyId: CME_ENERGY_CURVE_SOURCE.agencyId,
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 207,
    members: { instrumentCodes: CME_ENERGY_CURVE_SERIES.map((row) => row.code) },
  }),
  probePkg("us.multpl.valuation", "multpl 标普500 估值（CAPE / 市盈率）", {
    labelEn: "multpl S&P 500 Valuation",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 203,
    members: { instrumentCodes: ["us_shiller_cape", "us_sp500_pe"] },
  }),
  probePkg("us.cboe.market_statistics", "CBOE 市场波动率", {
    labelEn: "CBOE Market Statistics",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["VIXCLS", "VXVCLS"] },
  }),
  probePkg("us.eia.spot_prices", "EIA 现货价格", {
    labelEn: "Spot Prices",
    granularity: "DAILY",
    intervalHours: 6,
    sortOrder: 202,
    // 同一 FRED release 212「Spot Prices」：原油 + 汽柴油 + 航空煤油（eiaEnergyPricesFredSeedCatalog.ts）
    members: {
      fredSeriesIds: [
        "DCOILWTICO",
        "DCOILBRENTEU",
        "DGASNYH",
        "DGASUSGULF",
        "DDFUELNYH",
        "DJFUELUSGULF",
        "DHOILNYH",
      ],
    },
  }),
  probePkg("us.eia.natural_gas_spot", "EIA 天然气现货（亨利港）", {
    labelEn: "Natural Gas Spot and Futures Prices (NYMEX)",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["DHHNGSP"] },
  }),
  probePkg("us.eia.gasoline_diesel", "EIA 汽油与柴油零售价（周度）", {
    labelEn: "Gasoline and Diesel Fuel Update",
    granularity: "WEEKLY",
    intervalHours: 12,
    sortOrder: 202,
    members: { fredSeriesIds: ["GASREGW", "GASALLW", "GASDESW", "GASDESLSW"] },
  }),
  probePkg(EIA_WPSR_PACKAGE_ID, "EIA 周度石油状况报告（WPSR）", {
    labelEn: "EIA Weekly Petroleum Status Report",
    agencyId: "us-eia",
    granularity: "WEEKLY",
    intervalHours: 12,
    sortOrder: 202,
    members: { instrumentCodes: EIA_WPSR_SERIES.map((row) => row.code) },
  }),
  probePkg(EIA_PETROLEUM_MONTHLY_PACKAGE_ID, "EIA 美国石油供应月报（PSM）", {
    labelEn: "EIA Petroleum Supply Monthly (Crude Oil Field Production)",
    agencyId: "us-eia",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 203,
    members: { instrumentCodes: EIA_PETROLEUM_MONTHLY_SERIES.map((row) => row.code) },
  }),
  probePkg("us.ice.bofa_indices", "ICE BofA 债券利差指数", {
    labelEn: "ICE BofA Indices",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 202,
    members: { fredSeriesIds: ["BAMLH0A0HYM2", "BAMLC0A0CM"] },
  }),
  probePkg("us.frb.chargeoff_delinquency", "美国银行核销与拖欠率", {
    labelEn: "Charge-Off and Delinquency Rates on Loans and Leases at Commercial Banks",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 203,
    // DRSFRMACBS（单户抵押拖欠）/ CORCCACBS（信用卡核销，消费域）同属 Fed 同一发布
    members: { fredSeriesIds: ["DRCCLACBS", "DRBLACBS", "DRSFRMACBS", "CORCCACBS", "DRCRELEXFACBS"] },
  }),
  probePkg("us.nyfed.effr", "纽约联储：有效联邦基金利率", {
    labelEn: "Federal Funds Data",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 204,
    members: { fredSeriesIds: ["EFFR"], instrumentCodes: usovCodesForFred("EFFR") },
  }),
  probePkg("us.nyfed.rrp", "纽约联储：临时公开市场操作（回购/逆回购）", {
    labelEn: "Temporary Open Market Operations",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 205,
    members: {
      fredSeriesIds: [
        "RRPONTSYD",
        "RRPONTSYAWARD",
        "SRFTSYD",
        "RPONTTLD",
        "RPONTSYD",
        "RPONAGYD",
        "RPONMBSD",
        "RPONTSYSAD",
      ],
    },
  }),
  probePkg("us.nyfed.sofr", "纽约联储：SOFR", {
    labelEn: "Secured Overnight Financing Rate Data",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 212,
    members: { fredSeriesIds: ["SOFR"] },
  }),
  probePkg("us.fed.iorb", "美联储：准备金利率（IORB）", {
    labelEn: "Interest Rate on Reserve Balances",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 213,
    members: { fredSeriesIds: ["IORB"] },
  }),
  probePkg("us.chicagofed.nfci", "芝加哥联储金融条件指数", {
    labelEn: "Chicago Fed National Financial Conditions Index",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 206,
    members: { fredSeriesIds: ["NFCI", "ANFCI"] },
  }),
  probePkg("us.fred.weekly_economic_index", "周度经济指数", {
    labelEn: "Weekly Economic Index (Lewis-Mertens-Stock)",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 206,
    members: { fredSeriesIds: ["WEI"] },
  }),
  probePkg("us.stlouisfed.financial_stress_index", "圣路易斯联储金融压力指数", {
    labelEn: "St. Louis Fed Financial Stress Index",
    granularity: "WEEKLY",
    intervalHours: 6,
    sortOrder: 207,
    members: { fredSeriesIds: ["STLFSI4"] },
  }),
  probePkg("us.frb.sloos", "美联储高级信贷官意见调查（SLOOS）", {
    labelEn: "Senior Loan Officer Opinion Survey on Bank Lending Practices",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 207,
    members: { fredSeriesIds: ["DRTSCILM", "DRSDCILM", "DRTSSP", "SUBLPDRCSC"] },
  }),
  probePkg("us.frb.h8_bank_assets", "美国 H.8 商业银行资产负债", {
    labelEn: "H.8 Assets and Liabilities of Commercial Banks in the United States",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 208,
    members: { fredSeriesIds: ["BUSLOANS", ...H8_CORE_IDS] },
  }),
  probePkg("us.freddiemac.pmms", "Freddie Mac 抵押利率（PMMS）", {
    labelEn: "Primary Mortgage Market Survey",
    granularity: "WEEKLY",
    intervalHours: 6,
    sortOrder: 210,
    members: { fredSeriesIds: ["MORTGAGE30US", "MORTGAGE15US"] },
  }),
  probePkg("us.census.homeownership", "美国自有住房率", {
    labelEn: "Housing Vacancies and Homeownership",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 211,
    members: { fredSeriesIds: ["RHORUSQ156N"] },
  }),
  probePkg("us.treasury.mts", "美国财政部 MTS 月报", {
    labelEn: "Monthly Treasury Statement",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 214,
    members: {
      fredSeriesIds: ["MTSDS133FMS"],
      instrumentCodes: [
        ...FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.mts").map(r => r.code),
        "treasury_mts_m01_receipts",
        "treasury_mts_m01_outlays",
        "treasury_mts_m01_deficit",
        "treasury_mts_m01_receipts_fytd",
        "treasury_mts_m01_outlays_fytd",
        "treasury_mts_m01_deficit_fytd",
        "treasury_mts_m09_rcpt_individual",
        "treasury_mts_m09_rcpt_corporate",
        "treasury_mts_m09_rcpt_payroll",
        "treasury_mts_m09_rcpt_excise",
        "treasury_mts_m09_outlay_interest",
        "treasury_mts_m09_outlay_defense",
        "treasury_mts_m09_outlay_social_security",
        "treasury_mts_m09_outlay_medicare",
        "treasury_mts_m09_mandatory_proxy",
        "treasury_mts_m09_discretionary_proxy",
      ],
    },
  }),
  probePkg(CP_WEEKLY_PACKAGE, "美国商业票据余额（周）", {
    agencyId: "us-frb", granularity: "WEEKLY", intervalHours: FINANCING_PROBE_HOURS, sortOrder: 214,
    members: { fredSeriesIds: CP_FRED_SERIES.map((row) => row.fredId) },
  }),
  probePkg("us.treasury.dts", "美国财政部 DTS 日频现金", {
    labelEn: "Daily Treasury Statement",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 215,
    members: {
      instrumentCodes: FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.dts").map(r => r.code),
    },
  }),
  probePkg("us.treasury.debt", "美国公共债务（Debt to the Penny）", {
    labelEn: "Debt to the Penny",
    granularity: "WEEKLY",
    intervalHours: 24,
    sortOrder: 216,
    members: { instrumentCodes: ["treasury_debt_penny_net_weekly"] },
  }),
  probePkg("us.treasury.debt_daily", "美国每日公共债务存量（Debt to the Penny）", {
    labelEn: "Debt to the Penny — Daily Debt Levels",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 218,
    members: {
      instrumentCodes: ["treasury_debt_penny_total_daily", "treasury_debt_penny_held_public_daily"],
    },
  }),
  probePkg("us.treasury.debt_levels", "美国联邦债务存量（季）", {
    labelEn: "Treasury Bulletin Debt",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 217,
    members: { fredSeriesIds: ["GFDEBTN", "FYGFDPUN", "GFDEGDQ188S", "FYGFGDQ188S"] },
  }),
  probePkg("us.treasury.holders", "美国国债持有人（Treasury Bulletin）", {
    agencyId: "us-treasury", granularity: "QUARTERLY", intervalHours: 168, sortOrder: 219,
    members: { fredSeriesIds: FISCAL_HOLDER_FRED.map(r => r.fredId) },
  }),
  probePkg("us.treasury.mspd", "美国月度公共债务及逐券明细", {
    agencyId: "us-treasury", granularity: "MONTHLY", intervalHours: 24, sortOrder: 219,
    members: { instrumentCodes: [...FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.mspd").map(r => r.code), "treasury_raw_mspd"] },
  }),
  probePkg("us.treasury.interest_rates", "美国存量国债平均利率", {
    agencyId: "us-treasury", granularity: "MONTHLY", intervalHours: 24, sortOrder: 219,
    members: { instrumentCodes: FISCAL_NATIVE_TREASURY.filter(r => r.packageId === "us.treasury.interest_rates").map(r => r.code) },
  }),
  probePkg("us.treasury.auctions", "美国国债官方拍卖记录", {
    agencyId: "us-treasury", granularity: "DAILY", intervalHours: 6, sortOrder: 219,
    members: { instrumentCodes: ["treasury_raw_auctions"] },
  }),
  probePkg("us.omb.fiscal_ratios", "美国 OMB 财政/GDP 比率", {
    labelEn: "Debt to Gross Domestic Product Ratios",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 218,
    members: {
      fredSeriesIds: [
        "FYFSGDA188S",
        "FYOIGDA188S",
        "GFDGDPA188S",
        "FYFRGDA188S",
        "FYONGDA188S",
      ],
    },
  }),
  pkg("us.bea.personal_income", "美国个人收入与支出", {
    labelEn: "Personal Income and Outlays",
    granularity: "MONTHLY",
    sortOrder: 220,
    calendar: {
      countryCodes: ["US"],
      keywords: ["personal income"],
      excludeKeywords: ["spending only"],
    },
    // 消费域追加：实际 PCE 耐用品/服务 + 储蓄率（同 BEA 月报）
    members: {
      fredSeriesIds: ["W875RX1", "DSPIC96", "PCEC96", "PCEDGC96", "PCESC96", "PSAVERT", "PCE", "PCEDG", "PCEND", "PCES"],
    },
  }),
  probePkg("us.frb.g19_consumer_credit", "美国 G.19 消费信贷", {
    labelEn: "G.19 Consumer Credit",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 226,
    members: { fredSeriesIds: ["TOTALSL", "REVOLSL"] },
  }),
  probePkg("us.frb.z1_household", "美国 Z.1 居民部门资产负债", {
    labelEn: "Z.1 Financial Accounts — Households",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 227,
    members: { fredSeriesIds: ["TNWBSHNO", "BOGZ1FL193020005Q", "BOGZ1FL193030205Q", "BOGZ1FL193034005Q"] },
  }),
  probePkg("us.philadelphiafed.consumer_credit", "美国大型银行信用卡额度使用率", {
    labelEn: "Philadelphia Fed Large Bank Consumer Credit",
    granularity: "QUARTERLY", intervalHours: 168, sortOrder: 227,
    members: { fredSeriesIds: ["RCCCBACTIVEUTILPCT50", "RCCCBACTIVEUTILPCT75", "RCCCBACTIVEUTILPCT90"] },
  }),
  probePkg("us.nyfed.household_credit", "美国居民债务与信贷（纽约联储）", {
    labelEn: "NY Fed Household Debt and Credit", agencyId: "us-nyfed",
    granularity: "QUARTERLY", intervalHours: 168, sortOrder: 227,
    members: { instrumentCodePatterns: ["nyfed_hhdc_*"] },
  }),
  probePkg("us.frb.household_dsr", "美国家庭偿债比率", {
    labelEn: "Household Debt Service Ratios",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 228,
    members: { fredSeriesIds: ["TDSP"] },
  }),
  {
    ...pkg(Z1_PACKAGE_ID, "美国 Z.1 私人部门信用", {
      labelEn: "Z.1 Financial Accounts — Private Sector Credit",
      agencyId: "us-frb",
      granularity: "QUARTERLY",
      calendar: { countryCodes: ["US"], keywords: ["z.1 financial accounts", "financial accounts of the united states"] },
      sortOrder: 257,
      members: {
        instrumentCodes: Z1_PRIVATE_CREDIT_SERIES.map(row => row.code),
        fredSeriesIds: ["TCMILBSNNB", "BOGZ1FA114104005Q", ...Z1_PRIVATE_CREDIT_SERIES.map(row => equivalentZ1FredId(row.id))],
      },
    }),
    release: { ...ecRule("QUARTERLY"), fallback: PRIVATE_CREDIT_RULE },
  },
  probePkg("us.frb.z1_corporate_bonds", "美国 Z.1 非金融企业公司债", {
    labelEn: "Z.1 Financial Accounts — Nonfinancial Corporate Bonds",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 257,
    members: { fredSeriesIds: ["CBLBSNNCB", "NCBCBLQ027S"] },
  }),
  probePkg(MANHEIM_MUVVI_PACKAGE_ID, "美国 Manheim 二手车批发价格指数", {
    labelEn: "Manheim Used Vehicle Value Index (Cox official XLSX)",
    agencyId: "us-cox-automotive",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 257,
    members: { instrumentCodes: [MANHEIM_MUVVI_CODE] },
  }),
  probePkg("us.finra.margin_statistics", "美国 FINRA 客户融资余额统计", {
    labelEn: "FINRA Customer Margin Statistics",
    agencyId: "us-finra",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 258,
    members: { instrumentCodePatterns: ["finra_us_margin_*"] },
  }),
  probePkg("us.french.daily_style_factors", "美国日频风格因子（French）", {
    agencyId: "us-ken-french", granularity: "DAILY", intervalHours: 24, sortOrder: 260,
    members: { instrumentCodePatterns: ["ff_us_*"] },
  }),
  probePkg("us.gekkotech.daily_market_breadth", "美国日频市场广度（公开成分重建）", {
    agencyId: "us-gekkotech-market-research", granularity: "DAILY", intervalHours: 6, sortOrder: 261,
    members: { instrumentCodePatterns: ["breadth_us_sp500_*"] },
  }),
  probePkg("us.gekkotech.daily_style_proxies", "美国日更风格代理（ETF收益差）", {
    agencyId: "us-gekkotech-market-research", granularity: "DAILY", intervalHours: 6, sortOrder: 262,
    members: { instrumentCodePatterns: ["style_proxy_us_*"] },
  }),
  // 年度更新的研究数据集，探测间隔取 168h（周）——比月频源更稀疏即可
  probePkg("us.ritter.ipo_statistics", "美国 IPO 月度统计（Ritter）", {
    labelEn: "US IPO Monthly Statistics (Ritter)",
    agencyId: "us-uf-ritter",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 259,
    members: { instrumentCodePatterns: ["ritter_us_ipo_*"] },
  }),
  probePkg("us.stlouisfed.recession_prob", "美国平滑衰退概率", {
    labelEn: "Smoothed U.S. Recession Probabilities",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 221,
    members: { fredSeriesIds: ["RECPROUSM156N"] },
  }),
  probePkg("us.stlouisfed.sahm", "美国 Sahm 规则", {
    labelEn: "Sahm Rule Recession Indicator (Real-time)",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 222,
    members: { fredSeriesIds: ["SAHMREALTIME"] },
  }),
  probePkg("us.census.mfg_trade_sales", "美国实际制造与贸易销售", {
    labelEn: "Real Manufacturing and Trade Industries Sales",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 223,
    members: { fredSeriesIds: ["CMRMTSPL"] },
  }),
  probePkg("us.chicagofed.cfnai", "芝加哥联储全国活动指数", {
    labelEn: "Chicago Fed National Activity Index",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 224,
    members: { fredSeriesIds: ["CFNAI"] },
  }),
  probePkg("us.nber.recession", "NBER 衰退标记", {
    labelEn: "NBER Recession Indicators",
    granularity: "MONTHLY",
    intervalHours: 168,
    sortOrder: 225,
    members: { fredSeriesIds: ["USREC"] },
  }),
  probePkg("us.nyfed.empire_state", "纽约联储：帝国州制造业指数", {
    labelEn: "Empire State Manufacturing Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 226,
    members: { fredSeriesIds: ["GACDISA066MSFRBNY"] },
  }),
  probePkg("us.philadelphiafed.mbos", "费城联储：制造业展望调查", {
    labelEn: "Manufacturing Business Outlook Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 227,
    members: { fredSeriesIds: ["GACDFSA066MSFRBPHI"] },
  }),
  probePkg("us.dallasfed.tmos", "达拉斯联储：得州制造业展望调查", {
    labelEn: "Texas Manufacturing Outlook Survey",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 228,
    members: { fredSeriesIds: ["BACTSAMFRBDAL"] },
  }),
  pkg("us.census.m3", "美国制造商订单与库存（M3）", {
    labelEn: "Manufacturer's Shipments, Inventories, and Orders (M3)",
    granularity: "MONTHLY",
    sortOrder: 229,
    calendar: {
      countryCodes: ["US"],
      keywords: ["durable goods", "factory orders"],
      excludeKeywords: ["wholesale", "retail", "inventories to sales"],
    },
    members: {
      fredSeriesIds: ["DGORDER", "ADXTNO", "NEWORDER", "AMDMUO", "AMTMTI"],
    },
  }),
  pkg("us.census.mtis", "美国制造与贸易库存销售（MTIS）", {
    labelEn: "Manufacturing and Trade Inventories and Sales",
    granularity: "MONTHLY",
    sortOrder: 230,
    calendar: {
      countryCodes: ["US"],
      keywords: ["business inventories", "inventory sales"],
      excludeKeywords: ["durable goods", "factory orders"],
    },
    members: {
      fredSeriesIds: ["BUSINV", "ISRATIO", "MNFCTRIRSA"],
    },
  }),
  pkg("us.frb.g17_capacity", "美国产能利用率（G.17）", {
    labelEn: "G.17 Capacity Utilization",
    agencyId: "us-bls",
    granularity: "MONTHLY",
    sortOrder: 231,
    calendar: {
      countryCodes: ["US"],
      keywords: ["capacity utilization"],
      excludeKeywords: ["industrial production"],
    },
    members: { fredSeriesIds: ["MCUMFN"] },
  }),
  probePkg("us.frb.h10_fx", "美国 H.10 外汇汇率", {
    labelEn: "H.10 Foreign Exchange Rates",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 232,
    members: {
      fredSeriesIds: ["DTWEXBGS", "DTWEXAFEGS", "DTWEXEMEGS", "DEXUSEU"],
    },
  }),
  pkg("us.bea.international_transactions", "美国国际交易账户", {
    labelEn: "U.S. International Transactions",
    granularity: "QUARTERLY",
    sortOrder: 233,
    calendar: {
      countryCodes: ["US"],
      keywords: ["current account", "international transactions"],
      excludeKeywords: ["goods trade balance", "trade balance"],
    },
    members: {
      fredSeriesIds: [...US_BOP_INTERNATIONAL_TRANSACTIONS_FRED_IDS],
    },
  }),
  probePkg("us.bea.iip", "美国国际投资头寸", {
    labelEn: "U.S. International Investment Position",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 234,
    members: {
      fredSeriesIds: ["IIPUSNETIQ", "IIPDIRELMVQ", "IIPPORTLQ", "IIPOTHELQ"],
    },
  }),
  probePkg("us.bea.corporate_profits", "美国企业利润（NIPA）", {
    labelEn: "BEA National Income: Corporate Profits",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 235,
    members: { fredSeriesIds: ["CP", "A053RC1Q027SBEA"] },
  }),
  probePkg("us.cass.freight_index", "Cass 货运指数", {
    labelEn: "Cass Freight Index Report",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 236,
    members: { fredSeriesIds: ["FRGSHPUSM649NCIS", "FRGEXPUSM649NCIS"] },
  }),
  // Zillow Research 每月中旬整表重发 ZORI（无固定日历，修订全部历史）
  probePkg("us.zillow.zori", "Zillow 观测租金指数（ZORI）", {
    labelEn: "Zillow Observed Rent Index",
    agencyId: "us-zillow",
    granularity: "MONTHLY",
    intervalHours: ZILLOW_ZORI_PROBE_HOURS,
    sortOrder: 238,
    members: { instrumentCodes: ["zillow_us_zori_sa"] },
  }),
  // NAHB/Wells Fargo HMI 官方月度 XLS（1985-01 起；含总指数与 3 个分项，整表回读修订）
  probePkg(NAHB_HMI_PACKAGE_ID, "美国 NAHB/富国银行建筑商信心指数（HMI）", {
    labelEn: "NAHB/Wells Fargo Housing Market Index (HMI)",
    agencyId: NAHB_HMI_AGENCY_ID,
    granularity: "MONTHLY",
    intervalHours: NAHB_HMI_PROBE_HOURS,
    sortOrder: 239,
    members: { instrumentCodes: NAHB_HMI_SERIES.map((row) => row.code) },
  }),
  // FHFA NMDB 季度存量房贷官方 ZIP/CSV（2013Q1 起；余额/笔数加权平均利率 + 利率分桶占比）
  probePkg(FHFA_NMDB_PACKAGE_ID, "美国 FHFA NMDB 存量房贷利率与分布", {
    labelEn: "FHFA NMDB Outstanding Residential Mortgage Statistics",
    agencyId: FHFA_NMDB_AGENCY_ID,
    granularity: "QUARTERLY",
    intervalHours: FHFA_NMDB_PROBE_HOURS,
    sortOrder: 240,
    members: { instrumentCodes: FHFA_NMDB_SERIES.map((row) => row.code) },
  }),
  // 美国住建部 HUD USHMC HousingDemand.xlsx（1968 起年度成屋销售；同时用于 2012-01 起月频历史回填）
  probePkg(HUD_EHS_PACKAGE_ID, "美国 HUD/NAR 成屋销售长历史", {
    labelEn: "HUD USHMC / NAR Existing Home Sales Historical Data",
    agencyId: HUD_EHS_AGENCY_ID,
    granularity: "ANNUAL",
    intervalHours: HUD_EHS_PROBE_HOURS,
    sortOrder: 241,
    members: { instrumentCodes: HUD_EHS_SERIES.map((row) => row.code) },
  }),
  // Realtor.com 全美活跃挂牌核心指标（FRED Release 462，月度，无固定经济日历）
  probePkg("us.realtor.housing_inventory", "美国 Realtor.com 挂牌房源库存", {
    labelEn: "Realtor.com Housing Inventory Core Metrics",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 242,
    members: { fredSeriesIds: ["ACTLISCOUUS", "MEDDAYONMARUS", "PRIREDCOUUS"] },
  }),
  // NAR 住房可负担性指数（FRED Release 236 FIXHAI，月度，每 24h 探测）
  probePkg("us.nar.housing_affordability", "美国 NAR 住房可负担性指数（HAI）", {
    labelEn: "NAR Housing Affordability Index",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 243,
    members: { fredSeriesIds: ["FIXHAI"] },
  }),
  // 美国人口普查局家庭收入与贫困年报（FRED Release 249，年度，每 168h 探测）
  probePkg("us.census.income_poverty", "美国家庭收入与贫困年报", {
    labelEn: "Income and Poverty in the United States",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 246,
    members: { fredSeriesIds: ["MEHOINUSA646N", "MEHOINUSA672N"] },
  }),
  // BTS 运输服务指数：货运 TSI、卡车及两条铁路货运序列（月度、滞后约 2 个月）
  probePkg("us.bts.rail_freight", "美国运输服务指数（BTS）", {
    labelEn: "BTS Transportation Services Index and Seasonally-Adjusted Transportation Data",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 237,
    members: {
      fredSeriesIds: [
        "RAILFRTCARLOADSD11",
        "RAILFRTINTERMODALD11",
        "TSIFRGHT",
        "TRUCKD11",
      ],
    },
  }),
];
