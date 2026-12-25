/**
 * GICS 11 一级行业 → 74 三级行业（Industry）→ 163 四级子行业（Sub-Industry）估值方法目录。
 *
 * 设计原则：
 * 1. 单一事实源：估值原型（Archetype）同时驱动「美股行业 · 子行业估值」页面、「股票数据」（/equity/data）
 *    系统内置模板（sys:val-*）以及 Research MCP 的 get_industry_valuation_guide 工具。
 * 2. 两层继承：74 个三级行业全部绑定默认估值原型；商业模式存在显著分化的四级子行业（如保险经纪 vs 承保险企、
 *    油气储运管道 vs 上游勘探、工业气体 vs 大宗化工、医疗医院 vs 医疗服务、半导体设计 vs 设备）提供精细覆盖。
 * 3. 纯函数无 DB 依赖，前后端与测试共用。
 */

import { GICS_SECTOR_DEFS, type GicsSector } from "./gicsCatalog";
import {
  GICS_INDUSTRIES,
  GICS_SUB_INDUSTRIES,
  getIndustryByCode,
  getIndustryStyle,
  lookupSubIndustry,
  type GicsIndustry,
  type GicsSubIndustry,
  type IndustryStyleTag,
} from "./gicsIndustryCatalog";

export type ValuationArchetypeId =
  | "pe-fcf"
  | "growth-ps"
  | "cyclical-ev"
  | "bank-pb-roe"
  | "insurer-pb"
  | "cap-markets"
  | "reit-ffo"
  | "utility-yield"
  | "biotech-rd";

export type ValuationSnapshotMetric = {
  /** 对应 stockData indicatorRegistry 中的指标 ID */
  indicatorId:
    | "val.pe"
    | "val.pb"
    | "val.ps"
    | "val.evToSales"
    | "val.evToEbitda"
    | "val.pToFfo"
    | "val.fcfYield"
    | "val.dividendYield"
    | "ratio.roeTtm"
    | "ratio.debtRatio"
    | "fs.grossMargin"
    | "fs.opMargin"
    | "growth.revenueYoY";
  shortLabel: string;
  format: "multiple" | "pct";
};

export type ValuationArchetype = {
  id: ValuationArchetypeId;
  /** 对应 /equity/data 系统内置模板 ID */
  templateId: string;
  /** 模板在「股票数据」中的名称 */
  templateName: string;
  /** 原型名称 */
  name: string;
  /** 导航树与筛选胶囊短标签 */
  badge: string;
  /** 首选估值方法 */
  primaryMethod: string;
  /** 辅助交叉核验估值法 */
  secondaryMethod: string;
  /** 适用商业与会计逻辑 */
  rationale: string;
  /** 常见估值陷阱 */
  pitfalls: string;
  /** 核心经营跟踪指标 */
  keyDrivers: readonly string[];
  /** 子行业公司列表中展示的 3 个专属估值/经营快照列 */
  snapshotMetrics: readonly [ValuationSnapshotMetric, ValuationSnapshotMetric, ValuationSnapshotMetric];
};

export type SubIndustryValuationOverride = {
  archetypeId: ValuationArchetypeId;
  /** 针对该四级子行业的补充说明（覆盖或增强默认逻辑） */
  overrideNote: string;
};

export type ResolvedValuationGuide = {
  archetype: ValuationArchetype;
  isOverridden: boolean;
  customNote: string | null;
};

export const VALUATION_ARCHETYPES: readonly ValuationArchetype[] = [
  {
    id: "pe-fcf",
    templateId: "sys:val-pe-fcf",
    templateName: "行业估值 · 成熟盈利与现金牛",
    name: "成熟盈利与现金牛型",
    badge: "PE · FCF",
    primaryMethod: "TTM PE + 自由现金流收益率（FCF Yield）",
    secondaryMethod: "EV / EBITDA + 股东总回报率（股息 + 回购）",
    rationale:
      "商业模式成熟、盈利波动可控、资本开支占比适中，会计净利润与自由现金流高度匹配，能够真实反映可分配给股东的长期回报。",
    pitfalls:
      "警惕靠举债回购做高 EPS、一次性非经常损益压低表观 PE，以及行业渗透率见顶增速换挡时的估值中枢下移。",
    keyDrivers: ["现金含量（经营现金流/净利）", "ROE 与营业利润率稳定性", "股息率 + 净回购率"],
    snapshotMetrics: [
      { indicatorId: "val.pe", shortLabel: "TTM PE", format: "multiple" },
      { indicatorId: "val.fcfYield", shortLabel: "FCF收益率", format: "pct" },
      { indicatorId: "ratio.roeTtm", shortLabel: "ROE", format: "pct" },
    ],
  },
  {
    id: "growth-ps",
    templateId: "sys:val-growth-ps",
    templateName: "行业估值 · 高成长与软件平台",
    name: "高成长与软件平台型",
    badge: "EV/S · 成长",
    primaryMethod: "EV / 营收（EV/Sales） + 自由现金流收益率",
    secondaryMethod: "市销率 PS + 远期盈利稳态 PE",
    rationale:
      "高毛利、轻有形资产、研发与获客投入前置，早期或扩张期 GAAP 净利受费用与股权激励压制；EV/Sales 兼顾净现金结构，配合增速与利润率验证经营杠杆。",
    pitfalls:
      "警惕高额股权激励（SBC）稀释真实每股自由现金流，以及营收增速放缓（失守 Rule of 40）引发的估值倍数与盈利预期双杀。",
    keyDrivers: ["营收同比与营收加速度", "毛利率与营业利润率扩张", "近 4 季净回购率（对冲股本稀释）"],
    snapshotMetrics: [
      { indicatorId: "val.evToSales", shortLabel: "EV/营收", format: "multiple" },
      { indicatorId: "growth.revenueYoY", shortLabel: "营收同比", format: "pct" },
      { indicatorId: "fs.grossMargin", shortLabel: "毛利率", format: "pct" },
    ],
  },
  {
    id: "cyclical-ev",
    templateId: "sys:val-cyclical-ev",
    templateName: "行业估值 · 重资产与周期工业",
    name: "重资产与周期资源型",
    badge: "EV/EBITDA · PB",
    primaryMethod: "EV / EBITDA + EV / 经营现金流",
    secondaryMethod: "市净率 PB + 跨周期自由现金流收益率",
    rationale:
      "固定资产折旧摊销重、有息负债结构差异大，且盈利随宏观或产能周期大幅波动；EV/EBITDA 剔除资本结构与折旧政策干扰，PB 为景气底部提供资产安全垫。",
    pitfalls:
      "谨防「周期顶部低 PE 陷阱」（景气高点暴利使表观 PE 极低，往往对应周期见顶），并关注高负债公司的维持性资本开支吞噬现金流。",
    keyDrivers: ["EBITDA 与营业利润率周期位置", "资本开支与自由现金流", "资产负债率与利息保障倍数"],
    snapshotMetrics: [
      { indicatorId: "val.evToEbitda", shortLabel: "EV/EBITDA", format: "multiple" },
      { indicatorId: "val.pb", shortLabel: "PB", format: "multiple" },
      { indicatorId: "val.fcfYield", shortLabel: "FCF收益率", format: "pct" },
    ],
  },
  {
    id: "bank-pb-roe",
    templateId: "sys:val-bank-pb-roe",
    templateName: "行业估值 · 银行与信贷机构",
    name: "银行与信贷资产型",
    badge: "PB · ROE",
    primaryMethod: "市净率 PB − ROE 矩阵 + 股息率",
    secondaryMethod: "TTM PE + 股东总回报率（分红 + 回购）",
    rationale:
      "银行与信贷机构的负债本身是生息原材料（EV 与工业自由现金流不适用）；资产负债表高度金融化，账面净资产真实度与可持续 ROE 直接决定合理 PB 溢价或折价。",
    pitfalls:
      "警惕信用周期转弱时不良拨备计提滞后导致的「虚高 ROE / 假低 PB」，以及长久期债券资产浮亏对净资产的侵蚀。",
    keyDrivers: ["ROE 与 ROA", "净利息收入与非息收入结构", "信用损失拨备与派息回购"],
    snapshotMetrics: [
      { indicatorId: "val.pb", shortLabel: "PB", format: "multiple" },
      { indicatorId: "ratio.roeTtm", shortLabel: "ROE", format: "pct" },
      { indicatorId: "val.dividendYield", shortLabel: "股息率", format: "pct" },
    ],
  },
  {
    id: "insurer-pb",
    templateId: "sys:val-insurer-pb",
    templateName: "行业估值 · 保险机构",
    name: "保险承保与浮存金型",
    badge: "PB · 承保ROE",
    primaryMethod: "市净率 PB − ROE + 每股净资产增长",
    secondaryMethod: "TTM PE + 回购与股息回报率",
    rationale:
      "承保型险企依靠保费浮存金投资与风险定价获取复利，账面净资产的可持续增速与跨巨灾周期的 ROE 是核心定价锚，传统 EV 与工业现金流指标不适用。",
    pitfalls:
      "警惕赔付准备金计提不足虚增当期利润、极端灾害年份赔付冲击，以及利率快速波动对固收投资组合账面净值的影响。",
    keyDrivers: ["ROE 与每股净资产增长", "已赚保费与赔付给付比例", "净投资收益与净回购率"],
    snapshotMetrics: [
      { indicatorId: "val.pb", shortLabel: "PB", format: "multiple" },
      { indicatorId: "ratio.roeTtm", shortLabel: "ROE", format: "pct" },
      { indicatorId: "val.pe", shortLabel: "TTM PE", format: "multiple" },
    ],
  },
  {
    id: "cap-markets",
    templateId: "sys:val-cap-markets",
    templateName: "行业估值 · 资本市场与金融服务",
    name: "资本市场与轻资本收费型",
    badge: "PE · 利润率",
    primaryMethod: "TTM PE + 营业利润率 / ROE",
    secondaryMethod: "自由现金流收益率（重资产负债表投行辅看 PB）",
    rationale:
      "交易所、金融数据指数、资管托管、保险经纪与支付网络以手续费或规模抽佣为核心，无需承担重信贷风险，规模效应与现金转化率高，宜按复利服务平台用 PE 定价。",
    pitfalls:
      "须区分轻资本基础设施（交易所/数据/支付/经纪）与重自营资产负债表投行：后者盈利随一级发行和交投周期剧烈波动，牛市峰值不宜给高 PE。",
    keyDrivers: ["营业利润率与 ROE", "营收同比与佣金/投行收入", "回购收益率与股息率"],
    snapshotMetrics: [
      { indicatorId: "val.pe", shortLabel: "TTM PE", format: "multiple" },
      { indicatorId: "fs.opMargin", shortLabel: "营业利润率", format: "pct" },
      { indicatorId: "ratio.roeTtm", shortLabel: "ROE", format: "pct" },
    ],
  },
  {
    id: "reit-ffo",
    templateId: "sys:val-reit-ffo",
    templateName: "行业估值 · REITs 不动产",
    name: "权益型 REITs 不动产型",
    badge: "P/FFO · 股息",
    primaryMethod: "市价 / FFO（P/FFO） + 股息率",
    secondaryMethod: "EV / EBITDA + 净债务与利息保障倍数",
    rationale:
      "持有实体物业的权益型 REIT 每年计提巨额房产折旧，严重压低 GAAP 净利润（而核心物业长期往往保值增值），使传统 PE 虚高失真；加回折旧摊销并扣除物业处置损益的 FFO 才是真实分红能力基准。",
    pitfalls:
      "切勿用传统 PE 与一般工商企业横向比价；高利率周期需重点核查存量债务到期重定价成本、出租率变化及维持性资本开支。",
    keyDrivers: ["每股 FFO 与 P/FFO 倍数", "股息率与租赁收入增速", "资产负债率与利息保障倍数"],
    snapshotMetrics: [
      { indicatorId: "val.pToFfo", shortLabel: "P/FFO", format: "multiple" },
      { indicatorId: "val.dividendYield", shortLabel: "股息率", format: "pct" },
      { indicatorId: "ratio.debtRatio", shortLabel: "负债率", format: "pct" },
    ],
  },
  {
    id: "utility-yield",
    templateId: "sys:val-utility-yield",
    templateName: "行业估值 · 公用事业与稳定高息",
    name: "公用事业与长约基础设施型",
    badge: "股息率 · EV/EBITDA",
    primaryMethod: "股息率 + TTM PE + EV / EBITDA",
    secondaryMethod: "派息率与利息保障倍数（相对美债利差定价）",
    rationale:
      "受监管电力燃气水务与能源管网具备准许资产回报率或长期照付不议合约，需求刚性但资本开支重、杠杆高；市场按「类久期高息资产」结合股息率利差与 EV/EBITDA 定价。",
    pitfalls:
      "电网与管网扩建期自由现金流常为负值，单看 FCF Yield 会误判；但须警惕无风险利率上行压制估值，以及派息率过高缺乏盈利支撑的伪高息陷阱。",
    keyDrivers: ["股息率与派息率安全性", "EV/EBITDA 与准许资本开支增长", "资产负债率与利息保障倍数"],
    snapshotMetrics: [
      { indicatorId: "val.dividendYield", shortLabel: "股息率", format: "pct" },
      { indicatorId: "val.pe", shortLabel: "TTM PE", format: "multiple" },
      { indicatorId: "val.evToEbitda", shortLabel: "EV/EBITDA", format: "multiple" },
    ],
  },
  {
    id: "biotech-rd",
    templateId: "sys:val-biotech-rd",
    templateName: "行业估值 · 研发驱动与生物科技",
    name: "研发管线与生物科技型",
    badge: "EV/S · 研发管线",
    primaryMethod: "EV / 营收（EV/Sales） + 商业化现金流（PE / FCF）",
    secondaryMethod: "研发投入强度 + 现金储备跑道（管线 rNPV 辅助）",
    rationale:
      "创新药与生物科技价值高度集中于在研管线临床推进与专利保护期，大额研发支出直接费用化压低当期会计利润；成长期重看 EV/Sales 与核心单品放量，成熟期结合 FCF Yield。",
    pitfalls:
      "成熟药企切忌只看表面低 PE 而忽视重磅药「专利悬崖（Patent Cliff）」；未盈利或早期生物科技须核查账面现金相对经营现金净流出的可支撑年数。",
    keyDrivers: ["营收增速与毛利率", "研发费用投入规模", "账面现金储备与经营现金流"],
    snapshotMetrics: [
      { indicatorId: "val.evToSales", shortLabel: "EV/营收", format: "multiple" },
      { indicatorId: "val.pe", shortLabel: "TTM PE", format: "multiple" },
      { indicatorId: "growth.revenueYoY", shortLabel: "营收同比", format: "pct" },
    ],
  },
];

const ARCHETYPE_BY_ID = new Map<ValuationArchetypeId, ValuationArchetype>(
  VALUATION_ARCHETYPES.map((a) => [a.id, a]),
);

export function getValuationArchetype(id: ValuationArchetypeId): ValuationArchetype {
  const hit = ARCHETYPE_BY_ID.get(id);
  if (!hit) throw new Error(`未知估值原型: ${id}`);
  return hit;
}

/** GICS 74 三级行业标准中文名 */
export const GICS_INDUSTRY_NAME_ZH: Record<string, string> = {
  // 10 Energy
  "101010": "能源设备与服务",
  "101020": "石油、天然气与消费用燃料",
  // 15 Materials
  "151010": "化学制品",
  "151020": "建筑材料",
  "151030": "容器与包装",
  "151040": "金属与采矿",
  "151050": "纸制品与林产品",
  // 20 Industrials
  "201010": "航空航天与国防",
  "201020": "建筑产品",
  "201030": "建筑与工程",
  "201040": "电气设备",
  "201050": "工业集团",
  "201060": "机械制造",
  "201070": "贸易公司与工业分销商",
  "202010": "商业服务与用品",
  "202020": "专业服务",
  "203010": "航空货运与物流",
  "203020": "客运航空",
  "203030": "海运",
  "203040": "陆路运输",
  "203050": "交通基础设施",
  // 25 Consumer Discretionary
  "251010": "汽车零部件",
  "251020": "汽车制造",
  "252010": "家庭耐用消费品",
  "252020": "休闲用品",
  "252030": "纺织品、服装与奢侈品",
  "253010": "酒店、餐饮与休闲",
  "253020": "综合消费者服务",
  "255010": "消费品分销商",
  "255030": "综合零售",
  "255040": "专营零售",
  // 30 Consumer Staples
  "301010": "必需消费品分销与零售",
  "302010": "饮料",
  "302020": "食品",
  "302030": "烟草",
  "303010": "家庭日用品",
  "303020": "个人护理用品",
  // 35 Health Care
  "351010": "医疗保健设备与用品",
  "351020": "医疗保健提供商与服务",
  "351030": "医疗保健技术",
  "352010": "生物科技",
  "352020": "制药",
  "352030": "生命科学工具与服务",
  // 40 Financials
  "401010": "银行",
  "402010": "金融服务",
  "402020": "消费金融",
  "402030": "资本市场",
  "402040": "抵押贷款房地产投资信托（mREITs）",
  "403010": "保险",
  // 45 Information Technology
  "451020": "信息技术服务",
  "451030": "软件",
  "452010": "通信设备",
  "452020": "科技硬件、存储与外设",
  "452030": "电子设备、仪器与元件",
  "453010": "半导体与半导体设备",
  // 50 Communication Services
  "501010": "综合电信服务",
  "501020": "无线电信服务",
  "502010": "传媒",
  "502020": "娱乐",
  "502030": "互动媒体与服务",
  // 55 Utilities
  "551010": "电力公用事业",
  "551020": "燃气公用事业",
  "551030": "综合公用事业",
  "551040": "水务公用事业",
  "551050": "独立发电与可再生能源发电",
  // 60 Real Estate
  "601010": "综合类 REITs",
  "601025": "工业地产 REITs",
  "601030": "酒店及度假村 REITs",
  "601040": "办公地产 REITs",
  "601050": "医疗保健地产 REITs",
  "601060": "住宅地产 REITs",
  "601070": "零售商业 REITs",
  "601080": "专业类 REITs",
  "602010": "房地产管理与开发",
};

/** GICS 163 四级子行业标准中文名 */
export const GICS_SUB_INDUSTRY_NAME_ZH: Record<string, string> = {
  // 10 Energy
  "10101010": "油气钻探",
  "10101020": "油气设备与服务",
  "10102010": "综合性油气",
  "10102020": "油气勘探与生产",
  "10102030": "油气炼制与销售",
  "10102040": "油气储运与管道",
  "10102050": "煤炭与消费用燃料",
  // 15 Materials
  "15101010": "大宗商品化工",
  "15101020": "多元化化工",
  "15101030": "化肥与农用化学品",
  "15101040": "工业气体",
  "15101050": "特种化学品",
  "15102010": "建筑材料",
  "15103010": "金属、玻璃与塑料容器",
  "15103020": "纸质与塑料包装材料",
  "15104010": "铝业",
  "15104020": "多元化金属与采矿",
  "15104025": "铜业",
  "15104030": "黄金",
  "15104040": "贵金属与矿产",
  "15104045": "白银",
  "15104050": "钢铁",
  "15105010": "林产品",
  "15105020": "纸制品",
  // 20 Industrials
  "20101010": "航空航天与国防",
  "20102010": "建筑产品",
  "20103010": "建筑与工程",
  "20104010": "电气部件与设备",
  "20104020": "重型电气设备",
  "20105010": "工业集团",
  "20106010": "工程机械与重型运输设备",
  "20106015": "农业与农用机械",
  "20106020": "工业机械、用品与零部件",
  "20107010": "贸易公司与工业分销商",
  "20201010": "商业印刷",
  "20201050": "环保与设施服务",
  "20201060": "办公服务与用品",
  "20201070": "综合支持服务",
  "20201080": "安防与报警服务",
  "20202010": "人力资源与就业服务",
  "20202020": "研究与咨询服务",
  "20202030": "数据处理与外包服务",
  "20301010": "航空货运与物流",
  "20302010": "客运航空",
  "20303010": "海运",
  "20304010": "铁路运输",
  "20304030": "公路货运",
  "20304040": "陆路客运",
  "20305010": "机场服务",
  "20305020": "高速公路与铁路轨道",
  "20305030": "海港与服务",
  // 25 Consumer Discretionary
  "25101010": "汽车零部件与设备",
  "25101020": "轮胎与橡胶",
  "25102010": "汽车制造商",
  "25102020": "摩托车制造商",
  "25201010": "消费电子",
  "25201020": "家居陈设",
  "25201030": "住宅建筑商",
  "25201040": "家用电器",
  "25201050": "家居器皿与特品",
  "25202010": "休闲用品",
  "25203010": "服装、配饰与奢侈品",
  "25203020": "鞋类",
  "25203030": "纺织品",
  "25301010": "博彩与赌场",
  "25301020": "酒店、度假村与邮轮",
  "25301030": "休闲设施",
  "25301040": "餐饮",
  "25302010": "教育服务",
  "25302020": "专业消费者服务",
  "25501010": "消费品分销商",
  "25503030": "综合电商与百货零售",
  "25504010": "服装零售",
  "25504020": "电脑与电子产品零售",
  "25504030": "家居装饰建材零售",
  "25504040": "其他专营零售",
  "25504050": "汽车零售与后市场",
  "25504060": "家居用品零售",
  // 30 Consumer Staples
  "30101010": "药品零售",
  "30101020": "食品分销商",
  "30101030": "食品超市零售",
  "30101040": "仓储会员店与必需品综合零售",
  "30201010": "啤酒酿造",
  "30201020": "烈酒与葡萄酒",
  "30201030": "软饮料与非酒精饮料",
  "30202010": "农产品与农业服务",
  "30202030": "包装食品与肉类",
  "30203010": "烟草",
  "30301010": "家庭日化用品",
  "30302010": "个人护理用品",
  // 35 Health Care
  "35101010": "医疗保健设备",
  "35101020": "医疗保健耗材",
  "35102010": "医药分销商",
  "35102015": "医疗保健服务",
  "35102020": "医院与医疗设施",
  "35102030": "管理式医疗与医保（MCO）",
  "35103010": "医疗保健信息技术",
  "35201010": "生物科技",
  "35202010": "制药",
  "35203010": "生命科学工具与服务",
  // 40 Financials
  "40101010": "多元化大型银行",
  "40101015": "区域性银行",
  "40201020": "综合金融服务",
  "40201030": "多行业控股集团",
  "40201040": "专业金融服务",
  "40201050": "商业与住宅按揭金融",
  "40201060": "交易与支付处理服务",
  "40202010": "消费金融与信用卡",
  "40203010": "资产管理与托管银行",
  "40203020": "投资银行与经纪业务",
  "40203030": "综合资本市场",
  "40203040": "金融交易所与数据服务",
  "40204010": "抵押贷款 REITs",
  "40301010": "保险经纪",
  "40301020": "人寿与健康保险",
  "40301030": "综合性保险",
  "40301040": "财产与意外伤害保险",
  "40301050": "再保险",
  // 45 Information Technology
  "45102010": "IT 咨询与其他服务",
  "45102030": "互联网服务与云基础设施",
  "45103010": "应用软件",
  "45103020": "系统与基础设施软件",
  "45201020": "通信设备",
  "45202030": "科技硬件、存储与外设",
  "45203010": "电子设备与精密仪器",
  "45203015": "电子元器件",
  "45203020": "电子制造服务（EMS）",
  "45203030": "科技产品分销商",
  "45301010": "半导体材料与设备",
  "45301020": "半导体芯片",
  // 50 Communication Services
  "50101010": "替代电信运营商",
  "50101020": "综合电信运营商",
  "50102010": "无线通信运营商",
  "50201010": "广告与营销传播",
  "50201020": "广播电视",
  "50201030": "有线电视与卫星通信",
  "50201040": "出版",
  "50202010": "影视与现场娱乐",
  "50202020": "互动家庭娱乐（游戏）",
  "50203010": "互动媒体与互联网平台",
  // 55 Utilities
  "55101010": "电力公用事业",
  "55102010": "燃气公用事业",
  "55103010": "综合公用事业",
  "55104010": "水务公用事业",
  "55105010": "独立发电商与能源交易商",
  "55105020": "可再生能源发电",
  // 60 Real Estate
  "60101010": "综合类 REITs",
  "60102510": "工业与物流地产 REITs",
  "60103010": "酒店及度假村 REITs",
  "60104010": "办公地产 REITs",
  "60105010": "医疗养老地产 REITs",
  "60106010": "多户公寓住宅 REITs",
  "60106020": "独栋出租住宅 REITs",
  "60107010": "零售商业地产 REITs",
  "60108010": "其他专业 REITs",
  "60108020": "自助仓储 REITs",
  "60108030": "通信铁塔 REITs",
  "60108040": "林地资源 REITs",
  "60108050": "数据中心 REITs",
  "60201010": "综合房地产经营",
  "60201020": "房地产运营公司",
  "60201030": "房地产开发",
  "60201040": "房地产服务与经纪",
};

/** 74 个 GICS 三级行业的默认估值原型及行业个性化提示 */
export const INDUSTRY_DEFAULT_VALUATION: Record<
  string,
  { archetypeId: ValuationArchetypeId; note?: string }
> = {
  // 10 Energy
  "101010": { archetypeId: "cyclical-ev", note: "油服订单滞后于油价与上游资本开支周期，重点跟踪 EV/EBITDA 与在手订单利润率。" },
  "101020": { archetypeId: "cyclical-ev", note: "上游勘探与炼化随油气价格及裂解价差波动，核心看 EV/EBITDA、EV/OCF 与自由现金流分红回购纪律。" },
  // 15 Materials
  "151010": { archetypeId: "cyclical-ev", note: "大宗化工与农化受产能投放和原料价差主导，看 EV/EBITDA 与 PB；工业气体与特种化工见子行业覆盖。" },
  "151020": { archetypeId: "cyclical-ev", note: "骨料水泥具备区域运输半径壁垒，结合基建地产周期用 EV/EBITDA 与自由现金流定价。" },
  "151030": { archetypeId: "cyclical-ev", note: "包装容器需求偏稳但设备折旧与负债较高，宜以 EV/EBITDA 与股息/FCF 收益率衡量。" },
  "151040": { archetypeId: "cyclical-ev", note: "矿业与金属盈利高度挂钩商品价格，用 EV/EBITDA 与 PB 评估，切忌在矿价高点追逐低表观 PE。" },
  "151050": { archetypeId: "cyclical-ev", note: "纸浆林产属典型库存与产能周期行业，以 EV/EBITDA 与市净率 PB 定价。" },
  // 20 Industrials
  "201010": { archetypeId: "pe-fcf", note: "军工与商用航空订单能见度长达数年，长期看 PE 与自由现金流转化率（交付爬坡期辅看 EV/EBITDA）。" },
  "201020": { archetypeId: "pe-fcf", note: "空调暖通与高端建材具备存量替换韧性与高 ROIC，主看 PE 与 FCF 收益率。" },
  "201030": { archetypeId: "cyclical-ev", note: "工程承包营运资金波动大、利润率薄，宜用 EV/EBITDA 结合在手合同现金流评估。" },
  "201040": { archetypeId: "pe-fcf", note: "电网自动化与电气设备受益长期电气化资本开支，按 PE、EV/EBITDA 与 ROE 定价。" },
  "201050": { archetypeId: "pe-fcf", note: "多元工业集团通常采用分部加总（SOTP），整体跟踪 PE、FCF 收益率与分拆提效进展。" },
  "201060": { archetypeId: "cyclical-ev", note: "工程与农用机械受投资与库存周期驱动，主看跨周期 EV/EBITDA 与中枢 PE，避免景气峰值低 PE 陷阱。" },
  "201070": { archetypeId: "pe-fcf", note: "工业分销商轻固定资产、逆周期释放营运现金流，适合用 PE 与自由现金流收益率定价。" },
  "202010": { archetypeId: "pe-fcf", note: "固废环保与设施服务拥有特许护城河与极稳定现金流，主看 PE 与 EV/EBITDA。" },
  "202020": { archetypeId: "pe-fcf", note: "征信、薪资处理与咨询属轻资产高复购数据服务，以 PE、FCF 收益率与营业利润率核心定价。" },
  "203010": { archetypeId: "cyclical-ev", note: "航空快递与货代兼具运价周期与机队重资产属性，综合看 EV/EBITDA 与 PE。" },
  "203020": { archetypeId: "cyclical-ev", note: "客运航空高经营杠杆、重飞机租赁负债且受油价冲击大，必须看含债务的 EV/EBITDA 而非单纯 PE。" },
  "203030": { archetypeId: "cyclical-ev", note: "海运运价弹性极大，景气高点 PE 常低至个位数，须以 PB 与跨周期 EV/EBITDA 防范周期见顶风险。" },
  "203040": { archetypeId: "pe-fcf", note: "北美一级铁路具备天然路网垄断壁垒，主看 PE、FCF 收益率与运营比率（营业利润率）；公路货运辅看周期 EV/EBITDA。" },
  "203050": { archetypeId: "utility-yield", note: "收费公路、港口与机场拥有特许经营现金流，按 EV/EBITDA 与股息率定价。" },
  // 25 Consumer Discretionary
  "251010": { archetypeId: "cyclical-ev", note: "汽车零部件受整车排产周期与年降压力制约，重资产低估值，主看 EV/EBITDA 与 FCF。" },
  "251020": { archetypeId: "cyclical-ev", note: "传统整车重资本且含金融信贷负债，宜看整车业务 EV/EBITDA 与 PB；智驾高成长车企辅看 EV/Sales。" },
  "252010": { archetypeId: "pe-fcf", note: "家电家居耐用品看 PE 与现金流回报；下属「住宅建筑商」具强地产周期属性，见子行业专属覆盖。" },
  "252020": { archetypeId: "pe-fcf", note: "玩具与户外休闲品牌看重库存健康度、PE 与自由现金流收益率。" },
  "252030": { archetypeId: "pe-fcf", note: "运动服饰与奢侈品核心看品牌溢价带来的毛利率、库存周转与 PE / FCF 收益率。" },
  "253010": { archetypeId: "pe-fcf", note: "轻资产特许加盟连锁餐饮/酒店高 ROE、强回购，适用 PE 与 FCF；重资产赌场邮轮辅看 EV/EBITDA。" },
  "253020": { archetypeId: "pe-fcf", note: "教育与本地生活连锁服务现金流前置，主看 PE 与自由现金流收益率。" },
  "255010": { archetypeId: "pe-fcf", note: "汽车售后与消费品分销格局集中、周转稳健，主看 PE 与 ROE。" },
  "255030": { archetypeId: "growth-ps", note: "大型综合电商平台兼具零售低毛利与云/广告高毛利生态，综合跟踪 EV/Sales、营业利润率释放与 FCF。" },
  "255040": { archetypeId: "pe-fcf", note: "家装建材与汽配专营零售（如 HD、ORLY）是美股典型高周转回购复利机器，核心看 PE、FCF 与净回购率。" },
  // 30 Consumer Staples
  "301010": { archetypeId: "pe-fcf", note: "商超与仓储会员店毛利薄但周转极快、会员费续费率高，主看 PE、现金流与资产周转效率。" },
  "302010": { archetypeId: "pe-fcf", note: "软饮与酒类拥有极强品牌定价权与高现金转化率，按 PE、FCF 收益率与股息率长期锚定。" },
  "302020": { archetypeId: "pe-fcf", note: "包装食品需求稳健但须关注商誉与原材料成本传导，综合看 PE、股息率与 EV/EBITDA。" },
  "302030": { archetypeId: "utility-yield", note: "烟草行业传统卷烟量缩价升、资本开支极低且高比例派息，市场首要按高股息率与低 PE 定价。" },
  "303010": { archetypeId: "pe-fcf", note: "日化龙头品牌护城河深厚、抗衰退，典型「现金牛 + 连续分红王」，核心看 PE、FCF 收益率与股息率。" },
  "303020": { archetypeId: "pe-fcf", note: "美妆个护高毛利且具消费升级属性，结合营收增速、毛利率与 PE 定价。" },
  // 35 Health Care
  "351010": { archetypeId: "pe-fcf", note: "高值医疗器械与耗材临床粘性强、复购稳定，享有长期较高 PE 与 FCF 溢价。" },
  "351020": { archetypeId: "pe-fcf", note: "管理式医疗医保（MCO）与医药分销看 PE 与自由现金流；重资产连锁医院见子行业 EV/EBITDA 覆盖。" },
  "351030": { archetypeId: "growth-ps", note: "医疗信息化与数字医疗兼具 SaaS 订阅特征，按 EV/Sales、毛利率与盈利转化跟踪。" },
  "352010": { archetypeId: "biotech-rd", note: "生物科技受临床数据读出与大单品商业化放量驱动，结合 EV/Sales、研发管线强度与商业化 PE 评估。" },
  "352020": { archetypeId: "pe-fcf", note: "大型跨国药企现金流充沛，主看 PE、FCF 收益率与股息率，同时必须结合在研管线对冲专利到期冲击。" },
  "352030": { archetypeId: "pe-fcf", note: "科研仪器、试剂耗材与 CXO 属于医药研发「卖水人」，常态看 PE 与 FCF，并跟踪生物医药投融资周期。" },
  // 40 Financials
  "401010": { archetypeId: "bank-pb-roe", note: "商业银行标准 PB-ROE 框架：ROE 持续高于权益成本的银行享有 >1x PB 溢价，同步核查净息差与拨备覆盖。" },
  "402010": { archetypeId: "cap-markets", note: "支付网络与金融科技处理商按轻资本高壁垒平台看 PE 与利润率；多元控股伯克希尔等见子行业 PB 覆盖。" },
  "402020": { archetypeId: "bank-pb-roe", note: "信用卡与消费信贷机构利差高但坏账对就业周期高度敏感，必须结合 PB-ROE 与信用损失拨备跟踪。" },
  "402030": { archetypeId: "cap-markets", note: "交易所、金融数据评级（高 PE 复利）与资管投行同属此组，主看 PE、营业利润率与 ROE（重资本投行辅看 PB）。" },
  "402040": { archetypeId: "bank-pb-roe", note: "抵押贷款型 mREITs 持有按揭债券靠杠杆赚取利差（非实体收租物业），按市净率 PB 折溢价与股息率定价，不适用 P/FFO。" },
  "403010": { archetypeId: "insurer-pb", note: "财险与寿险公司按 PB-ROE 与每股净资产复利定价；不承担承保风险的「保险经纪」见子行业 PE 覆盖。" },
  // 45 Information Technology
  "451020": { archetypeId: "pe-fcf", note: "IT 咨询与系统集成按人力交付与稳定现金流看 PE 与 FCF；高速云基础设施子行业见成长覆盖。" },
  "451030": { archetypeId: "growth-ps", note: "应用与系统软件订阅续费率高，高速成长期看 EV/Sales 与 Rule of 40，成熟软件巨头同步看 PE 与 FCF 收益率。" },
  "452010": { archetypeId: "pe-fcf", note: "网络与通信设备兼具政企硬件周期与软件维保订阅，主看 PE、毛利率与自由现金流收益率。" },
  "452020": { archetypeId: "pe-fcf", note: "消费电子生态与企业存储硬件龙头现金流极强、大额回购常态化，主看 PE、FCF 收益率与净回购率。" },
  "452030": { archetypeId: "pe-fcf", note: "连接器、精密仪器与电子元件工业客户分散、毛利稳健，主看 PE、营业利润率与 FCF 转化。" },
  "453010": { archetypeId: "cyclical-ev", note: "半导体兼具算力成长性与晶圆库存/资本开支周期：设备厂商重看跨周期 EV/EBITDA 与 PE，芯片设计见子行业说明。" },
  // 50 Communication Services
  "501010": { archetypeId: "utility-yield", note: "固网与综合电信运营商重频谱基站折旧、高负债、低增长，按高股息率、EV/EBITDA 与利息覆盖定价。" },
  "501020": { archetypeId: "utility-yield", note: "无线运营商进入现金流收获期后核心看 EV/EBITDA、自由现金流与股息/回购回报。" },
  "502010": { archetypeId: "cyclical-ev", note: "传统有线电视与广电背负较高并购债务，核心看 EV/EBITDA 与自由现金流；轻资产广告代理见子行业 PE 覆盖。" },
  "502020": { archetypeId: "growth-ps", note: "流媒体、游戏与现场娱乐固定内容投入具有强规模效应，结合 EV/Sales、营业利润率爬坡与 PE 评估。" },
  "502030": { archetypeId: "growth-ps", note: "搜索社交与数字广告平台兼具高毛利网络效应与 AI 资本开支周期，综合看 PE、EV/Sales 与 FCF 收益率。" },
  // 55 Utilities
  "551010": { archetypeId: "utility-yield", note: "受监管电力公司按准许资本回报率稳健增长，主看股息率、PE 与 EV/EBITDA，同时跟踪数据中心用电弹性。" },
  "551020": { archetypeId: "utility-yield", note: "城市燃气分销管网现金流稳定，按股息率、派息率与 PE 定价。" },
  "551030": { archetypeId: "utility-yield", note: "电、气、水综合公用事业以股息率相对国债利差、PE 与资产负债率核心跟踪。" },
  "551040": { archetypeId: "utility-yield", note: "水务公用事业需求最刚性、久期最长，常享有公用事业板块中较高的 PE 与稳定股息估值。" },
  "551050": { archetypeId: "cyclical-ev", note: "市场化独立发电商（IPP）与绿电不受固定准许收益保护，电价弹性与项目负债高，宜看 EV/EBITDA 与长约现金流。" },
  // 60 Real Estate
  "601010": { archetypeId: "reit-ffo", note: "跨业态综合物业 REITs，按 P/FFO、股息率与净债务杠杆率评估。" },
  "601025": { archetypeId: "reit-ffo", note: "物流仓储与工业地产 REITs 受益电商供应链与租金重签提价，主看 P/FFO 与同店租金增速。" },
  "601030": { archetypeId: "reit-ffo", note: "酒店度假村 REITs 租期最短（按夜计价），对商旅宏观周期最敏感，看 P/FFO 与 EV/EBITDA。" },
  "601040": { archetypeId: "reit-ffo", note: "办公楼 REITs 受远程办公空置率与租户装修改造资本开支影响大，看 P/FFO 的同时须严查净债务与续租现金流。" },
  "601050": { archetypeId: "reit-ffo", note: "养老社区与医疗物业 REITs 受益人口老龄化，核心看 P/FFO、股息率与运营商租金覆盖能力。" },
  "601060": { archetypeId: "reit-ffo", note: "多户公寓与独栋出租住宅 REITs 租约一年一签、抗通胀传导快，主看 P/FFO 与股息率。" },
  "601070": { archetypeId: "reit-ffo", note: "购物中心与社区商业长租约 REITs（Triple-Net）现金流极稳，按 P/FFO、股息率与利息保障倍数定价。" },
  "601080": { archetypeId: "reit-ffo", note: "数据中心、通信铁塔与自助仓储等高壁垒专业 REITs 兼具成长性，以 P/FFO、EV/EBITDA 与扩建回报率核心定价。" },
  "602010": { archetypeId: "cap-markets", note: "商业地产经纪、物管与地产数据平台并非收租 REIT，属轻资产收费模式，按 PE、EV/EBITDA 与 FCF 定价。" },
};

/** 商业模式与父级三级行业显著分化的四级子行业专属估值覆盖 */
export const SUB_INDUSTRY_VALUATION_OVERRIDES: Record<string, SubIndustryValuationOverride> = {
  "10102040": {
    archetypeId: "utility-yield",
    overrideNote: "油气储运与管网中游以长约管输通行费为主，对油气绝对价格敏感度低而分红极高，宜按「股息率 + EV/EBITDA + 利息覆盖」而非上游强周期模型估值。",
  },
  "15101040": {
    archetypeId: "pe-fcf",
    overrideNote: "工业气体龙头采用现场制气 15–20 年照付不议长约并附带通胀转嫁条款，现金流高度可预测，市场按「高壁垒复利现金牛（PE + FCF）」而非普通大宗周期化工定价。",
  },
  "15101050": {
    archetypeId: "pe-fcf",
    overrideNote: "涂料、工业清洗等特种化学品下游分散且配方粘性强，高毛利、轻资本，宜按「PE + FCF 收益率 + ROE」估值。",
  },
  "25201030": {
    archetypeId: "cyclical-ev",
    overrideNote: "住宅建筑商对按揭利率与土地存货周期高度敏感，市场核心锚定「市净率 PB + 跨周期中枢 PE + 净现金流回购」，切忌在地产景气最高点因个位数低 PE 盲目追高。",
  },
  "35102020": {
    archetypeId: "cyclical-ev",
    overrideNote: "营利性连锁医院拥有大量自有医疗物业与较高有息负债，二级市场与并购定价一致以「EV / EBITDA」为首要锚点。",
  },
  "40201030": {
    archetypeId: "insurer-pb",
    overrideNote: "多元控股集团（如伯克希尔）以保险浮存金加实业投资为核心，投资损益计入当期净利会严重扭曲单季 PE，必须以「市净率 PB 与每股账面净值长期复利」评估。",
  },
  "40201050": {
    archetypeId: "bank-pb-roe",
    overrideNote: "商业与住宅按揭金融承担信用与利率利差风险，资产负债表逻辑接近银行，适用「PB − ROE + 股息率」框架。",
  },
  "40301010": {
    archetypeId: "cap-markets",
    overrideNote: "保险经纪只撮合保单抽取佣金、完全不承担承保赔付风险，属轻资本高利润率现金流生意，按「TTM PE + 营业利润率 + FCF」定价，不适用承保险企的 PB 模型。",
  },
  "45102030": {
    archetypeId: "growth-ps",
    overrideNote: "互联网服务与云基础设施平台具备高经营杠杆与网络规模效应，按「EV/Sales + 营收增速 + FCF 利润率」跟踪。",
  },
  "45301020": {
    archetypeId: "pe-fcf",
    overrideNote: "Fabless 芯片设计龙头毛利率与自由现金流率极高，主看「TTM PE + FCF 收益率 + 营收增速（高成长期辅看 EV/Sales）」，同时留意下游去库存周期。",
  },
  "50201010": {
    archetypeId: "pe-fcf",
    overrideNote: "广告与营销传播集团属轻资产人力与创意服务业，无有线电视的重基建债务，宜按「PE + FCF 收益率 + 股息率」估值。",
  },
};

export function cleanGicsNameEn(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

export function getIndustryNameZh(code: string, fallbackEn?: string): string {
  return GICS_INDUSTRY_NAME_ZH[code] ?? (fallbackEn ? cleanGicsNameEn(fallbackEn) : code);
}

export function getSubIndustryNameZh(code: string, fallbackEn?: string): string {
  return GICS_SUB_INDUSTRY_NAME_ZH[code] ?? (fallbackEn ? cleanGicsNameEn(fallbackEn) : code);
}

export function resolveIndustryValuation(industryCode: string): ResolvedValuationGuide {
  const entry = INDUSTRY_DEFAULT_VALUATION[industryCode];
  if (!entry) {
    throw new Error(`Industry 缺少默认估值配置: ${industryCode}`);
  }
  return {
    archetype: getValuationArchetype(entry.archetypeId),
    isOverridden: false,
    customNote: entry.note ?? null,
  };
}

export function resolveSubIndustryValuation(
  industryCode: string,
  subIndustryCode?: string | null,
): ResolvedValuationGuide {
  if (subIndustryCode && SUB_INDUSTRY_VALUATION_OVERRIDES[subIndustryCode]) {
    const ov = SUB_INDUSTRY_VALUATION_OVERRIDES[subIndustryCode]!;
    return {
      archetype: getValuationArchetype(ov.archetypeId),
      isOverridden: true,
      customNote: ov.overrideNote,
    };
  }
  return resolveIndustryValuation(industryCode);
}

/** 构造跳转到 /equity/data 并自动加载对应池与估值模板的站内路径 */
export function buildStockDataValuationHref(
  poolId: string,
  templateId: string,
): string {
  const q = new URLSearchParams({ pool: poolId, template: templateId });
  return `/equity/data?${q.toString()}`;
}

export type StaticSubIndustryCatalogNode = {
  code: string;
  nameEn: string;
  nameZh: string;
  poolId: string;
  stockDataHref: string;
  valuation: ResolvedValuationGuide;
};

export type StaticIndustryCatalogNode = {
  code: string;
  nameEn: string;
  nameZh: string;
  sector: GicsSector;
  sectorNameZh: string;
  etf: string;
  industryGroup: string;
  style: IndustryStyleTag;
  poolId: string;
  stockDataHref: string;
  valuation: ResolvedValuationGuide;
  subIndustries: StaticSubIndustryCatalogNode[];
};

export function listStaticIndustryValuationNodes(sector?: GicsSector): StaticIndustryCatalogNode[] {
  const industries = sector ? GICS_INDUSTRIES.filter((i) => i.sector === sector) : GICS_INDUSTRIES;
  const sectorMap = new Map(GICS_SECTOR_DEFS.map((d) => [d.sector, d]));
  const subsByInd = new Map<string, GicsSubIndustry[]>();
  for (const sub of GICS_SUB_INDUSTRIES) {
    const arr = subsByInd.get(sub.industryCode) ?? [];
    arr.push(sub);
    subsByInd.set(sub.industryCode, arr);
  }
  return industries.map((ind: GicsIndustry): StaticIndustryCatalogNode => {
    const sDef = sectorMap.get(ind.sector)!;
    const valuation = resolveIndustryValuation(ind.code);
    const poolId = `industry:${ind.code}`;
    const subs = (subsByInd.get(ind.code) ?? []).map((sub): StaticSubIndustryCatalogNode => {
      const subVal = resolveSubIndustryValuation(ind.code, sub.subIndustryCode);
      const subPoolId = `subindustry:${sub.subIndustryCode}`;
      return {
        code: sub.subIndustryCode,
        nameEn: cleanGicsNameEn(sub.subIndustry),
        nameZh: getSubIndustryNameZh(sub.subIndustryCode, sub.subIndustry),
        poolId: subPoolId,
        stockDataHref: buildStockDataValuationHref(subPoolId, subVal.archetype.templateId),
        valuation: subVal,
      };
    });
    return {
      code: ind.code,
      nameEn: cleanGicsNameEn(ind.nameEn),
      nameZh: getIndustryNameZh(ind.code, ind.nameEn),
      sector: ind.sector,
      sectorNameZh: sDef.nameZh,
      etf: sDef.etf,
      industryGroup: cleanGicsNameEn(ind.industryGroup),
      style: getIndustryStyle(ind.code) ?? "cyclical",
      poolId,
      stockDataHref: buildStockDataValuationHref(poolId, valuation.archetype.templateId),
      valuation,
      subIndustries: subs,
    };
  });
}

export function lookupSubIndustryCodeByName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return lookupSubIndustry(raw);
}

export { getIndustryByCode };
