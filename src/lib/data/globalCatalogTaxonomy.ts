import { privateCreditPlacement } from "./scheduler/usPrivateCreditCatalog";
import { allItemsInGroup } from "@/lib/data/catalogTree";
import { randomUUID } from "@/lib/randomId";
import { buildUsCatalogLayoutCountry } from "./buildUsCatalogLayout";
import type { CatalogLayoutCategory, CatalogLayoutCountry } from "./catalogLayout";
import type { UnifiedCatalogCountry, UnifiedCatalogItem } from "./fredCatalog";
import { US_CATALOG_TOP_LEVEL, resolveUsCatalogPlacement, type UsCatalogTopLevel } from "./usCatalogTaxonomy";
import { BOJ_SERIES } from "./scheduler/boj/catalog";
import { JP_BOJ_BOP_SERIES } from "./scheduler/bojExternal/catalog";
import { JP_BOJ_CORE_SERIES } from "./scheduler/bojCore/catalog";
import { usTradePlacement } from "./scheduler/usTradeDetail/catalog";
import { NBS_CPI_BASE_WEIGHT_CODES, NBS_CPI_BASE_WEIGHT_SUBGROUP } from "./scheduler/nbsCpi/baseWeights";
import { MANHEIM_MUVVI_CODE } from "./scheduler/manheimMuvvi/catalog";

/** A leaf (a subgroup's direct indicators) must remain scannable in the picker. */
export const MAX_CATALOG_LEAF_ITEMS = 48;

export type GlobalCatalogPlacement = { category: UsCatalogTopLevel; subgroup: string };

const TOP_LEVEL = new Set<string>(US_CATALOG_TOP_LEVEL);
const p = (category: UsCatalogTopLevel, subgroup: string): GlobalCatalogPlacement => ({ category, subgroup });

function chinaPlacement(item: UnifiedCatalogItem): GlobalCatalogPlacement | null {
  const code = item.key.startsWith("mds:") ? item.key.slice(4) : "";
  const label = item.label;
  if (NBS_CPI_BASE_WEIGHT_CODES.includes(code)) return p("通胀与价格", NBS_CPI_BASE_WEIGHT_SUBGROUP);
  if (code.startsWith("nbs_cn_cpi_")) return p("通胀与价格", "CPI");
  if (code.startsWith("nbs_cn_ppi_")) {
    if (/(coal|oil_gas|ferrous_mining|nonferrous_mining|nonmetal_mining|mining_support|other_mining)/.test(code)) return p("通胀与价格", "PPI：采矿业");
    if (/(agri_food|food|beverage|tobacco|textile|apparel|leather|wood|furniture|paper|printing|culture_goods)/.test(code)) return p("通胀与价格", "PPI：消费品制造");
    if (/(petroleum_coal|chemicals|pharma|chemical_fiber|rubber_plastic|nonmetal_products)/.test(code)) return p("通胀与价格", "PPI：能源与材料");
    if (/(ferrous_smelting|nonferrous_smelting|metal_products|general_equipment|special_equipment|automobile|transport_equipment|electrical_equipment|electronics|instruments|repair)/.test(code)) return p("通胀与价格", "PPI：装备制造");
    if (/(power_heat|gas|water|resource_recycling|other_manufacturing)/.test(code)) return p("通胀与价格", "PPI：公用事业与其他");
    return p("通胀与价格", "PPI：总项与生产/生活资料");
  }
  if (code.startsWith("nbs_cn_mfg_") || code.startsWith("nbs_cn_non_mfg_") || code.startsWith("chov_c0[56]_")) return p("国民经济", "采购经理指数");
  if (code.startsWith("nbs_cn_industrial_")) {
    if (/(coal|mining|agri_food|food|textile|chemicals|pharma|metal|power_heat|gas|water)/.test(code)) return p("国民经济", "工业增加值：行业");
    if (/(state_owned|private|collective|cooperative|joint_stock|foreign_hkmt)/.test(code)) return p("国民经济", "工业增加值：经济类型");
    return p("国民经济", "工业增加值：总项与门类");
  }
  if (code.startsWith("nbs_cn_ipo_")) {
    if (/_(iron_ore|phosphate_ore|crude_salt|sulfuric_acid|caustic_soda|soda_ash|ethylene|chemical_fertilizer|pesticide|primary_plastic|synthetic_rubber|detergent|pharma_api|tcm_patent|chemical_fiber|synthetic_fiber|tire|plastic_products)_/.test(code)) {
      return p("国民经济", "工业产品产量：采矿与化工");
    }
    if (/_(feed|refined_edible_oil|sugar|fresh_chilled_meat|dairy|baijiu|beer|wine|soft_drinks|cigarettes)_/.test(code)) {
      return p("国民经济", "工业产品产量：食品轻工");
    }
    if (/_(yarn|cloth|silk_fabric|machine_paper|newsprint)_/.test(code)) {
      return p("国民经济", "工业产品产量：纺织造纸");
    }
    if (/_(cement|flat_glass|tempered_glass|laminated_glass|insulating_glass|pig_iron|crude_steel|steel_products|rebar|wire_rod|cold_rolled_sheet|wide_strip|welded_pipe|ferroalloy|alumina|ten_nonferrous|refined_copper|lead|zinc|primary_aluminum|aluminum_alloy|copper_products|aluminum_products)_/.test(code)) {
      return p("国民经济", "工业产品产量：建材与冶金");
    }
    if (/_(automobile|sedan|suv|truck|locomotive|emu|civil_steel_ship|generator_set|ac_motor)_/.test(code)) {
      return p("国民经济", "工业产品产量：交运设备");
    }
    if (/_(optical_cable|li_ion_battery|solar_cell|refrigerator|freezer|air_conditioner|washing_machine|computer|microcomputer|program_switch|base_station|fax|mobile_phone|color_tv|ic|optoelectronic|electrical_instrument|smart_watch|nev|smartphone)_/.test(code)) {
      return p("国民经济", "工业产品产量：电子电器");
    }
    return p("国民经济", "工业产品产量：装备制造");
  }
  if (code.startsWith("nbs_cn_epo_")) {
    if (/_(electricity|thermal_power|hydro_power|nuclear_power|wind_power|solar_power)_/.test(code)) {
      return p("国民经济", "能源产量：电力");
    }
    if (/_(crude_oil_processed|gasoline|kerosene|diesel|fuel_oil|naphtha|lpg|petroleum_coke|bitumen)_/.test(code)) {
      return p("国民经济", "能源产量：炼油产品");
    }
    return p("国民经济", "能源产量：一次能源");
  }
  if (code.startsWith("nbs_cn_apo_")) {
    if (/_(meat|pork|beef|mutton|milk|eggs|aquatic)_/.test(code)) {
      return p("国民经济", "农产品产量：畜牧水产");
    }
    return p("国民经济", "农产品产量：农作物");
  }
  if (code.startsWith("nbs_cn_ie_")) return p("国民经济", "工业企业财务");
  if (code.startsWith("nbs_cn_caputil_")) return p("国民经济", "工业产能利用率");
  if (code.startsWith("nbs_cn_gdp_")) return p("国民经济", /支出|最终消费|资本形成|净出口/.test(label) ? "GDP：支出法" : "GDP：生产法与总项");
  if (code.startsWith("nbs_cn_pop_")) {
    if (/birth_rate|death_rate|natural_growth_rate/.test(code)) return p("劳动力市场", "人口动态");
    if (/age_|dependency_/.test(code)) return p("劳动力市场", "年龄结构与抚养比");
    if (/life_expectancy/.test(code)) return p("劳动力市场", "预期寿命");
    return p("劳动力市场", "人口规模");
  }
  if (code.startsWith("nbs_cn_fai_")) return p("国民经济", "固定资产投资");
  if (code.startsWith("nbs_cn_retail_goods_")) return p("国民经济", /粮油|饮料|烟酒|服装|化妆|日用|书报|体育/.test(label) ? "商品零售：日常消费" : "商品零售：耐用及大宗消费");
  if (code.startsWith("nbs_cn_retail_")) return p("国民经济", "社会消费品零售");
  if (code.startsWith("nbs_cn_realestate_")) {
    if (/70城|新建商品住宅|二手住宅/.test(label)) return p("地产与建筑", "70 城住房价格");
    if (/到位资金/.test(label)) return p("地产与建筑", "房地产：开发资金");
    if (/待售面积/.test(label)) return p("地产与建筑", "房地产：待售库存");
    if (/销售面积|销售额|交易网签/.test(label)) return p("地产与建筑", "房地产：销售与交易");
    if (/施工面积|新开工面积|竣工面积/.test(label)) return p("地产与建筑", "房地产：施工与交付");
    if (/开发投资/.test(label)) return p("地产与建筑", "房地产：开发投资");
    return p("地产与建筑", "房地产开发、销售与资金");
  }
  if (code.startsWith("mof_cn_fiscal_")) return p("财政与公共债务", /支出/.test(label) ? "财政支出" : /基金/.test(label) ? "政府性基金" : "一般公共预算收入");
  if (code.startsWith("mof_cn_budget_")) {
    const scope = code.includes("_national_") ? "全国" : code.includes("_central_") ? "中央" : "地方";
    if (code.includes("_capital_")) return p("财政与公共债务", `国资预算：${scope}`);
    if (code.includes("_social_")) {
      const kind = /pension/.test(code) ? "养老" : /medical|maternity/.test(code) ? "医疗与生育" : /injury|unemployment/.test(code) ? "工伤与失业" : "总量";
      return p("财政与公共债务", `社保基金：${scope}${kind}`);
    }
  }
  if (code.startsWith("pbc_cn_")) return /利率|LPR/.test(label) ? p("利率与信用市场", "贷款利率") : p("货币政策与流动性", "货币、信贷与社会融资");
  if (code.startsWith("nfra_cn_banking_total_")) {
    return p("金融条件与银行", "银行业规模与结构");
  }
  if (code.startsWith("nfra_cn_commercial_bank_")) {
    if (/正常类|关注类|不良|次级|可疑|损失|拨备/.test(label)) {
      return p("金融条件与银行", "商业银行资产质量");
    }
    if (/流动性|存贷比|备付金|稳定资金/.test(label)) {
      return p("金融条件与银行", "商业银行流动性");
    }
    if (/利润|利润率|净息差|非利息收入|成本收入/.test(label)) {
      return p("金融条件与银行", "商业银行盈利能力");
    }
    return p("金融条件与银行", "商业银行资本与市场风险");
  }
  if (code.startsWith("safe_cn_")) return /外汇储备|黄金/.test(label) ? p("对外与汇率", "外汇储备与黄金") : /结售汇|收付款/.test(label) ? p("对外与汇率", "银行结售汇与跨境资金") : p("对外与汇率", "国际收支、投资头寸与外债");
  if (code.startsWith("mofcom_cn_trade_")) return /贸易方式/.test(label) ? p("对外与汇率", "货物贸易：贸易方式") : /国别|地区/.test(label) ? p("对外与汇率", "货物贸易：国别地区") : p("对外与汇率", "货物贸易：总额");
  // 海关主要商品量值表：按「进/出口 × 量/额/价」拆成 6 组，每组 25 条，
  // 和上面商务部的三个维度并列在「对外与汇率」下（不按数量硬切成 ·1/·2）。
  if (code.startsWith("gacc_cn_")) {
    const side = code.startsWith("gacc_cn_imp_") ? "进口" : "出口";
    const measure = code.endsWith("_price") ? "单价" : code.endsWith("_qty") ? "数量" : "金额";
    return p("对外与汇率", `主要商品：${side}${measure}`);
  }
  return null;
}

/** Maps every country's source category into the same top-level taxonomy as the US. */
export function resolveGlobalCatalogPlacement(item: UnifiedCatalogItem): GlobalCatalogPlacement {
  if (item.countryCode === "US") {
    const privateCredit = privateCreditPlacement(item.key);
    if (privateCredit) return privateCredit;
    const known = resolveUsCatalogPlacement({ key: item.key, label: item.label, legacyCategory: item.categoryName });
    if (known.category !== "未分配" && known.subgroup) return { category: known.category, subgroup: known.subgroup };
  }
  if (item.countryCode === "US" && item.key.startsWith("mds:nyfed_hhdc_")) return p("金融条件与银行", "居民消费信贷");
  if (item.countryCode === "US" && /^fred:BOGZ1FL1930(20005|30205|34005)Q$/.test(item.key)) return p("金融条件与银行", "居民流动性资产");
  if (item.countryCode === "US" && item.key.startsWith("fred:RCCCBACTIVEUTILPCT")) return p("金融条件与银行", "居民消费信贷");
  if (item.countryCode === "US" && item.key.startsWith("mds:style_proxy_us_")) return p("利率与信用市场", "美股日更风格代理");
  if (item.countryCode === "US" && item.key.startsWith("mds:ff_us_")) return p("利率与信用市场", "美股风格因子");
  if (item.countryCode === "US" && item.key.startsWith("mds:breadth_us_sp500_")) return p("利率与信用市场", "美股市场广度");
  if (item.countryCode === "US" && item.key === `mds:${MANHEIM_MUVVI_CODE}`) {
    return p("通胀与价格", "二手车批发价格");
  }
  if (item.countryCode === "US" && item.key.startsWith("mds:census_us_trade_")) {
    return p("对外与汇率", usTradePlacement(item.key.slice(4)) ?? "贸易");
  }
  if (["EU", "EA", "DE", "FR", "IT", "ES", "NL", "PL"].includes(item.countryCode)) {
    const code = item.key.startsWith("mds:") ? item.key.slice(4) : "";
    if (code.startsWith("eurostat_") || code.startsWith("ecb_ea_")) {
      if (code.endsWith("_gdp_real_index_sa")) return p("国民经济", "GDP：实际总量");
      if (code.endsWith("_hicp_all_items")) return p("通胀与价格", "HICP");
      if (code.endsWith("_unemployment_rate_sa")) return p("劳动力市场", "失业率");
      if (code.endsWith("_industrial_production_sa")) return p("国民经济", "工业生产");
      if (code.endsWith("_retail_volume_sa")) return p("国民经济", "零售销售");
      if (code.endsWith("_government_debt")) return p("财政与公共债务", "政府债务");
      if (code === "ecb_ea_deposit_facility_rate") return p("利率与信用市场", "ECB政策利率");
      if (code === "ecb_ea_m3_stock") return p("货币政策与流动性", "货币存量");
    }
  }
  if (item.countryCode === "JP") {
    const code = item.key.startsWith("mds:") ? item.key.slice(4) : "";
    if (code.startsWith("jp_estat_lfs_")) return p("劳动力市场", /participation_rate|employment_rate/.test(code) ? "劳动参与率与就业率" : "就业与失业人数");
    if (code.startsWith("jp_estat_cpi_2025_")) return p("通胀与价格", code.includes("_tokyo_") ? "CPI：东京区部（2025基期）" : "CPI：全国（2025基期）");
    if (code.startsWith("jp_estat_household_")) return p("国民经济", "家庭消费与收入");
    if (code.startsWith("esri_jp_consumer_conf_") || code === "jpov_c15_consumer_conf_sa") return p("国民经济", "消费者信心");
    if (code.startsWith("cao_jp_watchers_")) return p("国民经济", "景气调查");
    if (code.startsWith("meti_jp_retail_")) return p("国民经济", "零售销售");
    if (code.startsWith("esri_jp_machinery_orders_")) return p("国民经济", "设备投资与机械订单");
    if (code.startsWith("mof_jp_reserves_")) return p("对外与汇率", "外汇储备");
    if (code.startsWith("customs_jp_trade_")) return p("对外与汇率", "货物贸易：总额");
    if (code.startsWith("mof_jp_iip_") || code.startsWith("mof_jp_external_debt_")) return p("对外与汇率", "国际投资头寸与外债");
    if (code.startsWith("mof_jp_securities_")) return p("对外与汇率", "跨境证券投资");
    if (code.startsWith("mof_jp_corporate_")) return p("国民经济", "企业财务");
    if (code.startsWith("esri_jp_ci_")) return p("国民经济", "景气循环");
    if (code.startsWith("jp_mlit_housing_starts_")) return p("地产与建筑", "住宅开工");
    if (code === "jp_mlit_residential_property_price_index_sa") return p("地产与建筑", "住宅价格");
    if (code.startsWith("jp_sbj_population_")) return p("劳动力市场", "人口估计");
    if (code.startsWith("jp_mhlw_vital_")) return p("劳动力市场", "人口动态");
    if (code === "jp_stat_lfs_unemployment_rate_sa" || code === "jp_mhlw_active_job_openings_ratio_sa") return p("劳动力市场", "就业与失业人数");
    if (code.startsWith("mof_jp_fiscal_")) return p("财政与公共债务", "中央政府财政决算");
    if (code === "mof_jp_general_bonds_outstanding") return p("财政与公共债务", "中央政府债务");
    if (code.startsWith("jnto_jp_visitor_arrivals_")) return p("对外与汇率", "入境旅游");
    if (code.startsWith("jta_jp_")) return p("对外与汇率", "入境旅游");
    if (code.startsWith("mhlw_jp_mls_")) return p("劳动力市场", "就业、失业与工资");
    if (code.startsWith("meti_jp_iip_")) return p("国民经济", "工业生产、出货与库存");
    if (code.startsWith("esri_jp_gdp_")) {
      if (code.endsWith("_deflator_sa")) return p("通胀与价格", "GDP平减指数");
      if (code.endsWith("_real_qoq_sa") || code.endsWith("_real_contribution_sa")) return p("国民经济", "GDP：实际增长与贡献");
      return p("国民经济", "GDP：支出法季调年率");
    }
    const boj = [...BOJ_SERIES, ...JP_BOJ_BOP_SERIES, ...JP_BOJ_CORE_SERIES].find((row) => row.instrumentCode === code);
    if (boj) return p(boj.category, boj.subgroup);
    if (code.startsWith("mof_jp_jgb_") || /^jpov_c0[678]_/.test(code)) return p("利率与信用市场", "国债收益率曲线");
  }
  // 来源根目录下仍按九大经济主题展开；这里为跨国/市场数据源补足稳定的业务落点。
  if (item.countryCode === "SRC_CFTC") return p("对外与汇率", "商品期货持仓");
  if (item.countryCode === "SRC_WTO") return p("对外与汇率", "国际贸易与关税");
  if (item.countryCode === "SRC_BIS") {
    return p("金融条件与银行", "国际银行、信贷与偿债能力");
  }
  if (item.countryCode === "SRC_IMF") {
    return p("国民经济", "国际宏观与经济展望");
  }
  if (item.countryCode === "SRC_WORLDBANK" && item.key.startsWith("mds:wb_cmo_crude_")) {
    return p("通胀与价格", "大宗商品与能源价格");
  }
  if (item.countryCode === "SRC_OWID") {
    return p("国民经济", "全球石油产消与能源结构");
  }
  if (item.countryCode === "CN") {
    const hit = chinaPlacement(item);
    if (hit) return hit;
  }

  const text = `${item.categoryName} ${item.label}`.toLowerCase();
  if (/cpi|ppi|price|inflation|通胀|价格|物价/.test(text)) return p("通胀与价格", "综合价格指标");
  if (/unemploy|employment|labor|labour|wage|就业|失业|工资|劳动力/.test(text)) return p("劳动力市场", "就业、失业与工资");
  if (/central bank|money|monetary|m0|m1|m2|liquidity|货币|流动性|存款|贷款|社融/.test(text)) return p("货币政策与流动性", "货币与信贷");
  if (/rate|yield|bond|credit|interest|利率|收益率|债券|信贷/.test(text)) return p("利率与信用市场", "利率、债券与信贷");
  if (/bank|financial condition|金融条件|银行/.test(text)) return p("金融条件与银行", "金融条件与银行体系");
  if (/fiscal|government|debt|budget|财政|政府|债务|预算/.test(text)) return p("财政与公共债务", "财政收支与公共债务");
  if (/house|housing|property|real estate|construction|地产|房地产|住房|建筑/.test(text)) return p("地产与建筑", "房地产与建筑");
  if (/trade|export|import|exchange|foreign|reserve|external|贸易|出口|进口|汇率|外汇|国际收支|外债/.test(text)) return p("对外与汇率", "贸易、汇率与外部部门");
  if (/industry|industrial|pmi|retail|consumption|investment|gdp|output|生产|工业|制造|消费|零售|投资|国民经济|核算|景气/.test(text)) return p("国民经济", "增长、生产与需求");
  return p("国民经济", "其他宏观指标");
}

const FREQUENCY_GROUPS = [
  { frequency: "年", label: "年频" },
  { frequency: "季度", label: "季频" },
  { frequency: "月", label: "月频" },
  { frequency: "周", label: "周频" },
  { frequency: "日", label: "日频" },
] as const;

/**
 * 频率是目录叶节点的第一排序维度：同一业务子层里的年/季/月/周/日指标
 * 必须分入名称明确的独立子目录，且按由低频到高频顺序展示。
 */
function boundedSubgroups(items: UnifiedCatalogItem[], subgroup: string) {
  return FREQUENCY_GROUPS.flatMap(({ frequency, label }) => {
    const sorted = items
      .filter((item) => item.frequency === frequency)
      .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    if (sorted.length === 0) return [];
    const baseName = `${subgroup}（${label}）`;
    if (sorted.length <= MAX_CATALOG_LEAF_ITEMS) return [{ name: baseName, items: sorted }];
    return Array.from({ length: Math.ceil(sorted.length / MAX_CATALOG_LEAF_ITEMS) }, (_, index) => ({
      name: `${baseName}·${index + 1}`,
      items: sorted.slice(index * MAX_CATALOG_LEAF_ITEMS, (index + 1) * MAX_CATALOG_LEAF_ITEMS),
    }));
  });
}

function buildUsLayoutWithFallback(items: UnifiedCatalogItem[]): CatalogLayoutCountry {
  const base = buildUsCatalogLayoutCountry(items);
  const byKey = new Map(items.map((item) => [item.key, item]));
  const categories = base.categories
    .filter((category) => category.name !== "未分配")
    .map((category) => ({ ...category, itemKeys: [...category.itemKeys], subgroups: category.subgroups.map((subgroup) => ({ ...subgroup, itemKeys: [...subgroup.itemKeys] })) }));
  const missing = base.categories.find((category) => category.name === "未分配")?.itemKeys ?? [];
  for (const key of missing) {
    const item = byKey.get(key);
    if (!item) continue;
    const placement = resolveGlobalCatalogPlacement(item);
    let category = categories.find((candidate) => candidate.name === placement.category);
    if (!category) {
      category = { id: randomUUID(), name: placement.category, itemKeys: [], subgroups: [] };
      categories.push(category);
    }
    let subgroup = category.subgroups.find((candidate) => candidate.name === placement.subgroup);
    if (!subgroup) {
      subgroup = { id: randomUUID(), name: placement.subgroup, itemKeys: [] };
      category.subgroups.push(subgroup);
    }
    subgroup.itemKeys.push(key);
  }
  for (const category of categories) {
    // 目录模型只有一层子目录。把原本直接挂在主题下的指标放进“主题指标”
    // 业务组后统一按频率拆分，保证整棵树不存在混频末端列表。
    const directItems = category.itemKeys
      .map((key) => byKey.get(key))
      .filter((item): item is UnifiedCatalogItem => !!item);
    category.itemKeys = [];
    const inputSubgroups = [
      ...category.subgroups,
      ...(directItems.length
        ? [{ id: randomUUID(), name: `${category.name}指标`, itemKeys: directItems.map((item) => item.key) }]
        : []),
    ];
    category.subgroups = inputSubgroups.flatMap((subgroup) => {
      const subgroupItems = subgroup.itemKeys.map((key) => byKey.get(key)).filter((item): item is UnifiedCatalogItem => !!item);
      return boundedSubgroups(subgroupItems, subgroup.name).map((chunk) => ({ id: randomUUID(), name: chunk.name, itemKeys: chunk.items.map((item) => item.key) }));
    });
  }
  return { countryCode: "US", categories };
}

export function buildGlobalCatalogLayout(countries: UnifiedCatalogCountry[]): CatalogLayoutCountry[] {
  return countries.map((country) => {
    if (country.code === "US") return buildUsLayoutWithFallback(country.categories.flatMap(allItemsInGroup));
    const grouped = new Map<string, Map<string, UnifiedCatalogItem[]>>();
    for (const sourceGroup of country.categories) for (const item of allItemsInGroup(sourceGroup)) {
      const placement = resolveGlobalCatalogPlacement(item);
      if (!TOP_LEVEL.has(placement.category)) throw new Error(`Unknown top-level category: ${placement.category}`);
      const bySubgroup = grouped.get(placement.category) ?? new Map<string, UnifiedCatalogItem[]>();
      const values = bySubgroup.get(placement.subgroup) ?? [];
      values.push(item);
      bySubgroup.set(placement.subgroup, values);
      grouped.set(placement.category, bySubgroup);
    }
    const categories: CatalogLayoutCategory[] = US_CATALOG_TOP_LEVEL.flatMap((name) => {
      const bySubgroup = grouped.get(name);
      if (!bySubgroup) return [];
      return [{
        id: randomUUID(),
        name,
        itemKeys: [],
        subgroups: [...bySubgroup.entries()].flatMap(([subgroup, items]) => boundedSubgroups(items, subgroup).map((chunk) => ({ id: randomUUID(), name: chunk.name, itemKeys: chunk.items.map((item) => item.key) }))),
      }];
    });
    return { countryCode: country.code, categories };
  });
}
