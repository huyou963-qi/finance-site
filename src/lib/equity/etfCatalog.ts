/**
 * 站内精选美股宽基 / 板块 / 行业主题 / 跨资产 ETF 目录。
 *
 * 设计约束：
 * - 不写入 mds.equity_security（该表被财报/因子/Form 4/同业估值等 30+ 个股链路共享），
 *   以独立代码白名单提供检索、元数据与日线同步，避免 ETF 污染个股池。
 * - 行情统一走既有 mds.equity_daily_bar + equityPriceStore（Yahoo db-first + 每日同步）。
 */

import { normalizeGicsSector, type GicsSector } from "./gicsCatalog";
import { resolveGicsIndustryName, resolveGicsSubIndustryName } from "./gicsIndustryCatalog";

export type CuratedEtfCategory =
  | "benchmark"
  | "sector"
  | "industry_theme"
  | "fixed_income_commodity";

export type CuratedEtfDef = {
  symbol: string;
  name: string;
  nameZh: string;
  exchange: "NYSE Arca" | "Nasdaq" | "Cboe BZX";
  category: CuratedEtfCategory;
  gicsSector: GicsSector | null;
  gicsIndustry: string | null;
  gicsSubIndustry: string | null;
  aliases: readonly string[];
};

export const CURATED_ETFS: readonly CuratedEtfDef[] = [
  // ── 宽基基准 ──
  {
    symbol: "SPY",
    name: "SPDR S&P 500 ETF Trust",
    nameZh: "标普500 ETF",
    exchange: "NYSE Arca",
    category: "benchmark",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["标普500", "S&P 500", "大盘"],
  },
  {
    symbol: "QQQ",
    name: "Invesco QQQ Trust",
    nameZh: "纳斯达克100 ETF",
    exchange: "Nasdaq",
    category: "benchmark",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["纳指100", "纳斯达克100", "Nasdaq 100"],
  },
  {
    symbol: "IWM",
    name: "iShares Russell 2000 ETF",
    nameZh: "罗素2000小盘股 ETF",
    exchange: "NYSE Arca",
    category: "benchmark",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["罗素2000", "小盘股", "Russell 2000"],
  },
  {
    symbol: "DIA",
    name: "SPDR Dow Jones Industrial Average ETF",
    nameZh: "道琼斯工业指数 ETF",
    exchange: "NYSE Arca",
    category: "benchmark",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["道指", "道琼斯", "Dow Jones"],
  },
  {
    symbol: "VTI",
    name: "Vanguard Total Stock Market ETF",
    nameZh: "全美股市场 ETF",
    exchange: "NYSE Arca",
    category: "benchmark",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["全美股", "Total Market"],
  },

  // ── GICS 11 一级板块 SPDR ETF ──
  {
    symbol: "XLK",
    name: "Technology Select Sector SPDR Fund",
    nameZh: "科技板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Information Technology",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["科技", "信息技术", "Tech Sector"],
  },
  {
    symbol: "XLF",
    name: "Financial Select Sector SPDR Fund",
    nameZh: "金融板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Financials",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["金融", "金融板块"],
  },
  {
    symbol: "XLE",
    name: "Energy Select Sector SPDR Fund",
    nameZh: "能源板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Energy",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["能源", "能源板块"],
  },
  {
    symbol: "XLV",
    name: "Health Care Select Sector SPDR Fund",
    nameZh: "医疗保健板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Health Care",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["医疗", "医药", "医疗保健"],
  },
  {
    symbol: "XLI",
    name: "Industrial Select Sector SPDR Fund",
    nameZh: "工业板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Industrials",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["工业", "工业板块"],
  },
  {
    symbol: "XLY",
    name: "Consumer Discretionary Select Sector SPDR",
    nameZh: "可选消费板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Consumer Discretionary",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["可选消费", "非必需消费"],
  },
  {
    symbol: "XLP",
    name: "Consumer Staples Select Sector SPDR",
    nameZh: "必需消费板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Consumer Staples",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["必需消费", "日常消费"],
  },
  {
    symbol: "XLB",
    name: "Materials Select Sector SPDR Fund",
    nameZh: "原材料板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Materials",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["原材料", "材料板块"],
  },
  {
    symbol: "XLU",
    name: "Utilities Select Sector SPDR Fund",
    nameZh: "公用事业板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Utilities",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["公用事业", "电力"],
  },
  {
    symbol: "XLC",
    name: "Communication Services Select Sector SPDR",
    nameZh: "通信服务板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Communication Services",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["通信", "通信服务"],
  },
  {
    symbol: "XLRE",
    name: "Real Estate Select Sector SPDR Fund",
    nameZh: "房地产板块 ETF",
    exchange: "NYSE Arca",
    category: "sector",
    gicsSector: "Real Estate",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["房地产", "REITs", "地产板块"],
  },

  // ── 核心细分行业 / 主题 ETF ──
  {
    symbol: "ITB",
    name: "iShares U.S. Home Construction ETF",
    nameZh: "美国住宅建筑 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Consumer Discretionary",
    gicsIndustry: "Household Durables",
    gicsSubIndustry: "Homebuilding",
    aliases: ["住宅建筑", "建筑商", "房屋建筑", "地产建筑", "Homebuilders", "Home Construction"],
  },
  {
    symbol: "XHB",
    name: "SPDR S&P Homebuilders ETF",
    nameZh: "标普住宅建筑商 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Consumer Discretionary",
    gicsIndustry: "Household Durables",
    gicsSubIndustry: "Homebuilding",
    aliases: ["住宅建筑商", "建筑商", "家居建材", "Homebuilders"],
  },
  {
    symbol: "VNQ",
    name: "Vanguard Real Estate ETF",
    nameZh: "Vanguard 房地产 REITs ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Real Estate",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["房地产", "REITs", "Vanguard地产"],
  },
  {
    symbol: "IYR",
    name: "iShares U.S. Real Estate ETF",
    nameZh: "iShares 美国房地产 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Real Estate",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["房地产", "REITs", "iShares地产"],
  },
  {
    symbol: "REM",
    name: "iShares Mortgage Real Estate ETF",
    nameZh: "iShares 美国按揭 REITs ETF",
    exchange: "Cboe BZX",
    category: "industry_theme",
    gicsSector: "Financials",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["按揭REITs", "mREIT", "抵押贷款ETF", "Mortgage REIT"],
  },
  {
    symbol: "SMH",
    name: "VanEck Semiconductor ETF",
    nameZh: "VanEck 半导体 ETF",
    exchange: "Nasdaq",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: "Semiconductors & Semiconductor Equipment",
    gicsSubIndustry: "Semiconductors",
    aliases: ["半导体", "半导体ETF", "芯片", "芯片ETF", "Semiconductor"],
  },
  {
    symbol: "SOXX",
    name: "iShares Semiconductor ETF",
    nameZh: "安硕半导体 ETF",
    exchange: "Nasdaq",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: "Semiconductors & Semiconductor Equipment",
    gicsSubIndustry: "Semiconductors",
    aliases: ["半导体", "半导体ETF", "芯片", "芯片ETF", "安硕半导体ETF", "Semiconductor"],
  },
  {
    symbol: "IGV",
    name: "iShares Expanded Tech-Software Sector ETF",
    nameZh: "美股软件行业 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: "Software",
    gicsSubIndustry: "Application Software",
    aliases: ["软件", "SaaS", "软件ETF", "Tech Software"],
  },
  {
    symbol: "HACK",
    name: "Amplify Cybersecurity ETF",
    nameZh: "网络安全 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: "Software",
    gicsSubIndustry: "Systems Software",
    aliases: ["网络安全", "Cybersecurity"],
  },
  {
    symbol: "BOTZ",
    name: "Global X Robotics & Artificial Intelligence ETF",
    nameZh: "机器人与人工智能 ETF",
    exchange: "Nasdaq",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["机器人", "人工智能", "AI", "Robotics"],
  },
  {
    symbol: "KBE",
    name: "SPDR S&P Bank ETF",
    nameZh: "美国银行 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Financials",
    gicsIndustry: "Banks",
    gicsSubIndustry: null,
    aliases: ["银行", "银行股", "Banks"],
  },
  {
    symbol: "KRE",
    name: "SPDR S&P Regional Banking ETF",
    nameZh: "美国区域银行 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Financials",
    gicsIndustry: "Banks",
    gicsSubIndustry: "Regional Banks",
    aliases: ["区域银行", "地区银行", "Regional Banks"],
  },
  {
    symbol: "KIE",
    name: "SPDR S&P Insurance ETF",
    nameZh: "美国保险 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Financials",
    gicsIndustry: "Insurance",
    gicsSubIndustry: null,
    aliases: ["保险", "保险股", "Insurance"],
  },
  {
    symbol: "XBI",
    name: "SPDR S&P Biotech ETF",
    nameZh: "标普生物科技 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Health Care",
    gicsIndustry: "Biotechnology",
    gicsSubIndustry: "Biotechnology",
    aliases: ["生物科技", "生物医药", "创新药", "Biotech"],
  },
  {
    symbol: "IBB",
    name: "iShares Biotechnology ETF",
    nameZh: "纳斯达克生物科技 ETF",
    exchange: "Nasdaq",
    category: "industry_theme",
    gicsSector: "Health Care",
    gicsIndustry: "Biotechnology",
    gicsSubIndustry: "Biotechnology",
    aliases: ["生物科技", "生物医药", "Biotech"],
  },
  {
    symbol: "XOP",
    name: "SPDR S&P Oil & Gas Exploration & Production ETF",
    nameZh: "油气开采 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Energy",
    gicsIndustry: "Oil, Gas & Consumable Fuels",
    gicsSubIndustry: "Oil & Gas Exploration & Production",
    aliases: ["油气开采", "页岩油", "Oil & Gas E&P"],
  },
  {
    symbol: "OIH",
    name: "VanEck Oil Services ETF",
    nameZh: "油田服务 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Energy",
    gicsIndustry: "Energy Equipment & Services",
    gicsSubIndustry: "Oil & Gas Equipment & Services",
    aliases: ["油服", "油田服务", "Oil Services"],
  },
  {
    symbol: "XRT",
    name: "SPDR S&P Retail ETF",
    nameZh: "美国零售 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Consumer Discretionary",
    gicsIndustry: "Broadline Retail",
    gicsSubIndustry: null,
    aliases: ["零售", "消费零售", "Retail"],
  },
  {
    symbol: "XME",
    name: "SPDR S&P Metals & Mining ETF",
    nameZh: "金属与采矿 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Materials",
    gicsIndustry: "Metals & Mining",
    gicsSubIndustry: null,
    aliases: ["金属", "采矿", "矿业", "Metals & Mining"],
  },
  {
    symbol: "GDX",
    name: "VanEck Gold Miners ETF",
    nameZh: "金矿股 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Materials",
    gicsIndustry: "Metals & Mining",
    gicsSubIndustry: "Gold",
    aliases: ["金矿", "黄金股", "Gold Miners"],
  },
  {
    symbol: "ITA",
    name: "iShares U.S. Aerospace & Defense ETF",
    nameZh: "航空航天与国防 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Industrials",
    gicsIndustry: "Aerospace & Defense",
    gicsSubIndustry: "Aerospace & Defense",
    aliases: ["军工", "国防", "航空航天", "Aerospace & Defense"],
  },
  {
    symbol: "PAVE",
    name: "Global X U.S. Infrastructure Development ETF",
    nameZh: "美国基建 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Industrials",
    gicsIndustry: "Construction & Engineering",
    gicsSubIndustry: "Construction & Engineering",
    aliases: ["基建", "基础设施", "Infrastructure"],
  },
  {
    symbol: "JETS",
    name: "U.S. Global Jets ETF",
    nameZh: "全球航空 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Industrials",
    gicsIndustry: "Passenger Airlines",
    gicsSubIndustry: "Passenger Airlines",
    aliases: ["航空", "航空公司", "Airlines"],
  },
  {
    symbol: "ICLN",
    name: "iShares Global Clean Energy ETF",
    nameZh: "全球清洁能源 ETF",
    exchange: "Nasdaq",
    category: "industry_theme",
    gicsSector: "Utilities",
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["清洁能源", "新能源", "Clean Energy"],
  },
  {
    symbol: "TAN",
    name: "Invesco Solar ETF",
    nameZh: "光伏太阳能 ETF",
    exchange: "NYSE Arca",
    category: "industry_theme",
    gicsSector: "Information Technology",
    gicsIndustry: "Semiconductors & Semiconductor Equipment",
    gicsSubIndustry: "Semiconductors",
    aliases: ["光伏", "太阳能", "Solar"],
  },

  // ── 债券与商品代理 ETF ──
  {
    symbol: "TLT",
    name: "iShares 20+ Year Treasury Bond ETF",
    nameZh: "20年期以上美债 ETF",
    exchange: "Nasdaq",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["长债", "长期美债", "20年美债", "Treasury Bond"],
  },
  {
    symbol: "IEF",
    name: "iShares 7-10 Year Treasury Bond ETF",
    nameZh: "7-10年期美债 ETF",
    exchange: "Nasdaq",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["中期美债", "10年美债", "Treasury"],
  },
  {
    symbol: "LQD",
    name: "iShares iBoxx $ Investment Grade Corporate Bond ETF",
    nameZh: "投资级公司债 ETF",
    exchange: "NYSE Arca",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["投资级债", "信用债", "Investment Grade"],
  },
  {
    symbol: "HYG",
    name: "iShares iBoxx $ High Yield Corporate Bond ETF",
    nameZh: "高收益债 ETF",
    exchange: "NYSE Arca",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["高收益债", "垃圾债", "High Yield"],
  },
  {
    symbol: "GLD",
    name: "SPDR Gold Shares",
    nameZh: "黄金 ETF",
    exchange: "NYSE Arca",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["黄金", "Gold"],
  },
  {
    symbol: "SLV",
    name: "iShares Silver Trust",
    nameZh: "白银 ETF",
    exchange: "NYSE Arca",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["白银", "Silver"],
  },
  {
    symbol: "USO",
    name: "United States Oil Fund",
    nameZh: "美国原油 ETF",
    exchange: "NYSE Arca",
    category: "fixed_income_commodity",
    gicsSector: null,
    gicsIndustry: null,
    gicsSubIndustry: null,
    aliases: ["原油", "石油", "Crude Oil"],
  },
];

const CURATED_ETF_MAP = new Map<string, CuratedEtfDef>(
  CURATED_ETFS.map((item) => [item.symbol, item]),
);

export const CURATED_ETF_SYMBOLS: readonly string[] = CURATED_ETFS.map((item) => item.symbol);

export function getCuratedEtf(symbol: string): CuratedEtfDef | null {
  return CURATED_ETF_MAP.get(symbol.trim().toUpperCase()) ?? null;
}

export function searchCuratedEtfs(opts: {
  query?: string;
  gicsSector?: string;
  gicsIndustry?: string;
  gicsSubIndustry?: string;
}): CuratedEtfDef[] {
  const sectorFilter = opts.gicsSector
    ? (normalizeGicsSector(opts.gicsSector) ?? opts.gicsSector.trim())
    : null;
  const industryFilter = opts.gicsIndustry
    ? (resolveGicsIndustryName(opts.gicsIndustry) ?? opts.gicsIndustry.trim())
    : null;
  const subIndustryFilter = opts.gicsSubIndustry
    ? (resolveGicsSubIndustryName(opts.gicsSubIndustry) ?? opts.gicsSubIndustry.trim())
    : null;
  const q = opts.query?.trim().toLowerCase() ?? "";

  return CURATED_ETFS.filter((etf) => {
    if (sectorFilter && (etf.gicsSector ?? "").toLowerCase() !== sectorFilter.toLowerCase()) {
      return false;
    }
    if (industryFilter && (etf.gicsIndustry ?? "").toLowerCase() !== industryFilter.toLowerCase()) {
      return false;
    }
    if (subIndustryFilter && (etf.gicsSubIndustry ?? "").toLowerCase() !== subIndustryFilter.toLowerCase()) {
      return false;
    }
    if (!q) return true;
    const haystack = [
      etf.symbol,
      etf.name,
      etf.nameZh,
      etf.gicsSector ?? "",
      etf.gicsIndustry ?? "",
      etf.gicsSubIndustry ?? "",
      ...etf.aliases,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}
