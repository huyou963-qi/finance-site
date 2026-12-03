import type { ReleasePackageDef } from "../releasePackageTypes";
import { NBS_CPI_INSTRUMENT_CODES } from "../nbsCpi/catalog";
import { CAIXIN_PMI_INSTRUMENT_CODE } from "../tradingEconomicsIndicator/caixinPmiCatalog";
import { CAIXIN_SERVICES_PMI_INSTRUMENT_CODE } from "../tradingEconomicsIndicator/caixinServicesPmiCatalog";
import { CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE } from "../tradingEconomicsIndicator/caixinCompositePmiCatalog";
import { pkg, probePkg } from "./helpers";

export const CN_RELEASE_PACKAGES: readonly ReleasePackageDef[] = [
  pkg("cn.nbs.pmi", "中国采购经理指数", {
    labelEn: "China Purchasing Managers Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 132,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china manufacturing pmi",
        "chinese manufacturing pmi",
        "nbs manufacturing pmi",
      ],
      excludeKeywords: ["caixin", "s&p global", "flash"],
    },
    members: {
      instrumentCodes: [
        "chov_c05_mfg_pmi",
        "chov_c06_nm_pmi",
      ],
      instrumentCodePatterns: ["nbs_cn_mfg_*", "nbs_cn_non_mfg_*"],
    },
  }),
  pkg("cn.spglobal.manufacturing-pmi", "中国制造业PMI（民间口径）", {
    labelEn: "China Manufacturing PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog manufacturing pmi",
        "ratingdog china manufacturing pmi",
        "caixin manufacturing pmi",
        "caixin china manufacturing pmi",
      ],
      excludeKeywords: ["composite", "services", "non-manufacturing", "flash"],
    },
    members: {
      instrumentCodes: [CAIXIN_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.spglobal.services-pmi", "中国服务业PMI（民间口径）", {
    labelEn: "China General Services PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog services pmi",
        "ratingdog china services pmi",
        "ratingdog general services pmi",
        "caixin services pmi",
        "china general services pmi",
      ],
      excludeKeywords: ["composite", "manufacturing", "flash"],
    },
    members: {
      instrumentCodes: [CAIXIN_SERVICES_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.spglobal.composite-pmi", "中国综合PMI（民间口径）", {
    labelEn: "China General Composite PMI (S&P Global, private survey)",
    countryCode: "CN",
    granularity: "MONTHLY",
    sortOrder: 255,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "ratingdog composite pmi",
        "ratingdog china composite pmi",
        "ratingdog general composite pmi",
        "caixin composite pmi",
        "china general composite pmi",
      ],
      excludeKeywords: ["services", "manufacturing", "flash", "euro"],
    },
    members: {
      instrumentCodes: [CAIXIN_COMPOSITE_PMI_INSTRUMENT_CODE],
    },
  }),
  pkg("cn.nbs.cpi", "中国居民消费价格", {
    labelEn: "China Consumer Price Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 133,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china cpi", "chinese cpi", "china consumer price index"],
      // 日历常把中国 headline 写作 "CPI (YoY)"，不能排除 y/y 或 yoy。
      excludeKeywords: ["ppi", "core"],
    },
    members: { instrumentCodes: NBS_CPI_INSTRUMENT_CODES },
  }),
  pkg("cn.nbs.retail-sales", "中国社会消费品零售总额", {
    labelEn: "China Retail Sales",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 134,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china retail sales", "chinese retail sales", "retail sales"],
      excludeKeywords: ["u.s.", "us retail", "japan"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_retail_*"] },
  }),
  pkg("cn.nbs.ppi", "中国工业生产者出厂价格", {
    labelEn: "China Producer Price Index",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 135,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china ppi", "chinese ppi", "china producer price index"],
      excludeKeywords: ["cpi", "core"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ppi_*"] },
  }),
  pkg("cn.nbs.industrial-production", "中国规模以上工业增加值", {
    labelEn: "China Industrial Production",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: { countryCodes: ["CN"], keywords: ["china industrial production", "chinese industrial production"], excludeKeywords: ["pmi", "ppi"] },
    members: { instrumentCodePatterns: ["nbs_cn_industrial_*"] },
  }),
  // 工业主要产品实物产量与工业增加值同属「规模以上工业生产」月报附件产品段；日历对齐该报告。
  pkg("cn.nbs.industrial-product-output", "中国工业主要产品产量", {
    labelEn: "China Major Industrial Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china industrial production", "chinese industrial production"],
      excludeKeywords: ["pmi", "ppi", "profits"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ipo_*"] },
  }),
  pkg("cn.nbs.energy-product-output", "中国能源主要产品产量", {
    labelEn: "China Major Energy Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["china energy production", "chinese energy production"],
      excludeKeywords: ["pmi", "cpi"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_epo_*"] },
  }),
  // 国家数据农业产量为年频；无稳定 TE 预告，168h probe 捕获年报与修订。
  probePkg("cn.nbs.agriculture-product-output", "中国主要农产品产量", {
    labelEn: "China Major Agricultural Product Output",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 136,
    members: { instrumentCodePatterns: ["nbs_cn_apo_*"] },
  }),
  pkg("cn.nbs.industrial-enterprise-finance", "中国规模以上工业企业利润与存货", {
    labelEn: "China Industrial Enterprise Profits and Inventories",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china industrial profits",
        "chinese industrial profits",
        "china industrial enterprise profits",
      ],
      excludeKeywords: ["pmi", "capacity"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_ie_*"] },
  }),
  pkg("cn.nbs.industrial-capacity-utilization", "中国工业产能利用率", {
    labelEn: "China Industrial Capacity Utilization",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "QUARTERLY",
    sortOrder: 136,
    calendar: {
      countryCodes: ["CN"],
      keywords: [
        "china capacity utilization",
        "chinese capacity utilization",
        "china industrial capacity utilization",
      ],
      excludeKeywords: ["pmi", "profits"],
    },
    members: { instrumentCodePatterns: ["nbs_cn_caputil_*"] },
  }),
  pkg("cn.nbs.gdp", "中国国内生产总值", {
    labelEn: "China Gross Domestic Product",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "QUARTERLY",
    sortOrder: 137,
    calendar: { countryCodes: ["CN"], keywords: ["china gdp", "chinese gdp", "china gross domestic product"], excludeKeywords: ["pmi", "ppi"] },
    members: { instrumentCodePatterns: ["nbs_cn_gdp_*"] },
  }),
  // 年度人口随统计公报/国民经济运行情况发布，无稳定 TE 预告；168h probe 捕获年更与修订。
  probePkg("cn.nbs.population", "中国人口", {
    labelEn: "China Population",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 137,
    members: { instrumentCodePatterns: ["nbs_cn_pop_*"] },
  }),
  pkg("cn.nbs.fixed-asset-investment", "中国固定资产投资", {
    labelEn: "China Fixed Asset Investment",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 138,
    calendar: { countryCodes: ["CN"], keywords: ["china fixed asset investment", "chinese fixed asset investment", "china fixed investment"], excludeKeywords: ["real estate price"] },
    members: { instrumentCodePatterns: ["nbs_cn_fai_*"] },
  }),
  // 开发投资随国民经济运行稿；70城房价另有价格指数月报。混合包要等两份同月
  // 都出齐才推进，且任一成员失败会污染整包数百序列——拆成两个发布包。
  pkg("cn.nbs.real-estate-property", "中国房地产开发与销售", {
    labelEn: "China Real Estate Development and Sales",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 139,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["China Property Investment", "China Real Estate Investment"],
    },
    members: {
      instrumentCodePatterns: ["nbs_cn_realestate_*"],
      sourceSeriesKeyPrefixes: ["property|"],
    },
  }),
  pkg("cn.nbs.real-estate-prices", "中国70城住房价格", {
    labelEn: "China 70-City Residential Prices",
    countryCode: "CN",
    agencyId: "cn-nbs",
    granularity: "MONTHLY",
    sortOrder: 139,
    calendar: {
      countryCodes: ["CN"],
      keywords: ["China House Price Index", "China Residential Property Prices"],
    },
    members: {
      instrumentCodePatterns: ["nbs_cn_realestate_*"],
      sourceSeriesKeyPrefixes: ["price|"],
    },
  }),
  // 外贸/海关商品原先挂 TE「中国贸易差额」日历：空跑后会跳到下一次 TE 事件，
  // 期间商务部已出数却不再探测。改 24h probe（同财政月报），不再依赖 TE。
  probePkg("cn.mofcom.trade", "中国货物贸易", {
    labelEn: "China Merchandise Trade",
    countryCode: "CN",
    agencyId: "cn-mofcom",
    granularity: "MONTHLY",
    sortOrder: 140,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["mofcom_cn_trade_*"] },
  }),
  // 英文海关月报常落后商务部数周；独立 24h probe，避免与 TE/外贸日历耦合。
  probePkg("cn.gacc.commodity", "中国海关主要商品量值", {
    labelEn: "China Customs Major Commodities in Quantity and Value",
    countryCode: "CN",
    agencyId: "cn-gacc",
    granularity: "MONTHLY",
    sortOrder: 141,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["gacc_cn_*"] },
  }),
  // 财政月报没有可靠的预告日历；按官方归档每日探测，避免 TE 无匹配时停更。
  probePkg("cn.mof.fiscal", "中国财政收支", {
    labelEn: "China Fiscal Revenue and Expenditure",
    countryCode: "CN",
    agencyId: "cn-mof",
    granularity: "MONTHLY",
    sortOrder: 139,
    intervalHours: 24,
    members: { instrumentCodePatterns: ["mof_cn_fiscal_*"] },
  }),
  probePkg("cn.mof.budget_accounts_final", "中国国资与社保基金年度决算", {
    labelEn: "China State Capital and Social Insurance Final Accounts",
    countryCode: "CN",
    agencyId: "cn-mof",
    granularity: "ANNUAL",
    intervalHours: 168,
    sortOrder: 140,
    members: { instrumentCodePatterns: ["mof_cn_budget_*"] },
  }),
  probePkg("cn.pbc.monetary-credit", "中国人民银行货币与信用", {
    labelEn: "PBC Monetary, Credit and Total Social Financing",
    countryCode: "CN",
    agencyId: "cn-pbc",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 250,
    members: { instrumentCodePatterns: ["pbc_cn_*"] },
  }),
  probePkg("cn.nfra.bank-assets-monthly", "中国银行业资产负债（月度，境内口径）", {
    labelEn: "China Banking Sector Assets and Liabilities (Domestic Scope)",
    countryCode: "CN",
    agencyId: "cn-nfra",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 511,
    members: {
      instrumentCodes: [
        "nfra_cn_banking_total_assets",
        "nfra_cn_banking_total_assets_yoy",
        "nfra_cn_banking_total_liabilities",
        "nfra_cn_banking_total_liabilities_yoy",
      ],
    },
  }),
  probePkg("cn.nfra.bank-supervision-quarterly", "中国商业银行主要监管指标（季度）", {
    labelEn: "China Commercial Bank Key Regulatory Indicators",
    countryCode: "CN",
    agencyId: "cn-nfra",
    granularity: "QUARTERLY",
    intervalHours: 24,
    sortOrder: 512,
    members: { instrumentCodePatterns: ["nfra_cn_commercial_bank_*"] },
  }),
  probePkg("cn.safe.external", "中国外汇与国际收支", {
    labelEn: "SAFE Monthly Foreign Exchange and Cross-border Flows",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "MONTHLY",
    intervalHours: 24,
    sortOrder: 251,
    members: { instrumentCodePatterns: ["safe_cn_reserve_*", "safe_cn_settlement_*", "safe_cn_payments_*"] },
  }),
  probePkg("cn.safe.bop-quarterly", "中国国际收支平衡表", {
    labelEn: "SAFE Balance of Payments",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 252,
    members: { instrumentCodePatterns: ["safe_cn_bop_*"] },
  }),
  probePkg("cn.safe.iip-quarterly", "中国国际投资头寸表", {
    labelEn: "SAFE International Investment Position",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 253,
    members: { instrumentCodePatterns: ["safe_cn_iip_*"] },
  }),
  probePkg("cn.safe.external-debt-quarterly", "中国全口径外债", {
    labelEn: "SAFE External Debt",
    countryCode: "CN",
    agencyId: "cn-safe",
    granularity: "QUARTERLY",
    intervalHours: 168,
    sortOrder: 254,
    members: { instrumentCodePatterns: ["safe_cn_debt_*"] },
  }),
];
