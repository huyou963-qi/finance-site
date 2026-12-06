export const Z1_SOURCE_ID = "fed-z1";
export const Z1_PROVIDER = "fed_z1_csv";
export const Z1_PACKAGE_ID = "us.frb.z1_private_credit";
export const Z1_ZIP_URL = "https://www.federalreserve.gov/releases/z1/current/z1_csv_files.zip";
export const PRIVATE_CREDIT_RULE = { type: "probe_interval", intervalHours: 168 } as const;

const sector = "私人部门债务";
const tools = "融资工具";
const holders = "信用供给机构";
const auxiliary = "信贷质量与调查";

function z1(id: string, table: string, zh: string, en: string, group: string, basis: "NSA" | "SAAR" | "SA" = "NSA") {
  return {
    id, code: `us_z1_${id.toLowerCase()}`, zh, en, group, basis,
    unit: id.startsWith("FG") ? "%" : "百万美元",
    unitEn: id.startsWith("FG") ? "Percent" : "Millions of U.S. Dollars",
    url: `https://www.federalreserve.gov/releases/z1/current/html/${table}.htm`,
    table,
  };
}

function pair(table: string, stock: string, flow: string, zh: string, en: string) {
  return [
    z1(stock, `${table}_s`, `${zh}余额`, `${en}, Level`, tools),
    z1(flow, `${table}_t`, `${zh}净融资`, `${en}, Transactions`, tools, "SAAR"),
  ];
}

function debt(stock: string, flow: string, growth: string, zh: string, en: string) {
  return [
    z1(stock, "D3_s", `${zh}债务余额（季调）`, `${en}; Debt Securities and Loans; Liability, Level`, sector, "SA"),
    z1(flow, "D3_t", `${zh}债务净融资`, `${en}; Debt Securities and Loans; Liability, Transactions`, sector, "SAAR"),
    z1(growth, "D3_g", `${zh}官方债务增速（年率）`, `${en}; Debt Securities and Loans; Liability, Growth Rate`, sector, "SAAR"),
  ];
}

function assets(table: string, loans: string, securities: string, zh: string, en: string, loanName = "Loans", securitiesName = "Debt Securities") {
  return [
    z1(loans, table, `${zh}持有${loanName === "Mortgages" ? "抵押贷款" : loanName.startsWith("Private Credit") ? "私人信贷贷款（成本口径）" : "贷款"}余额`, `${en}; ${loanName}; Asset, Level`, holders),
    z1(securities, table, `${zh}持有${securitiesName === "Corporate and Foreign Bonds" ? "公司债及外国债券" : "债务证券"}余额`, `${en}; ${securitiesName}; Asset, Level`, holders),
  ];
}

export const Z1_PRIVATE_CREDIT_SERIES = [
  ...debt("LA154104005", "FA154104005", "FG154104005", "美国居民及非营利机构", "Households and Nonprofit Organizations"),
  ...debt("LA144104005", "FA144104005", "FG144104005", "美国非金融企业合计", "Nonfinancial Business"),
  ...debt("LA104104005", "FA104104005", "FG104104005", "美国非金融公司制企业", "Nonfinancial Corporate Business"),
  ...pair("S11", "FL103163005", "FA103163005", "美国非金融公司制企业公司债（含权益型REITs）", "Nonfinancial Corporate Business; Corporate Bonds; Liability"),
  ...pair("S11", "FL103169100", "FA103169100", "美国非金融公司制企业商业票据", "Nonfinancial Corporate Business; Commercial Paper; Liability"),
  ...pair("S11", "FL143168005", "FA143168005", "美国非金融企业存款机构贷款（未另分类）", "Nonfinancial Business; Depository Institution Loans N.E.C.; Liability"),
  ...pair("S11_1", "FL103168005", "FA103168005", "美国非金融公司制企业存款机构贷款（未另分类）", "Nonfinancial Corporate Business; Depository Institution Loans N.E.C.; Liability"),
  ...pair("S11_2", "FL113168005", "FA113168005", "美国非金融非公司制企业存款机构贷款（未另分类）", "Nonfinancial Noncorporate Business; Depository Institution Loans N.E.C.; Liability"),
  ...pair("S11", "FL143169005", "FA143169005", "美国非金融企业其他贷款及垫款", "Nonfinancial Business; Other Loans and Advances; Liability"),
  ...pair("S11_1", "FL103169005", "FA103169005", "美国非金融公司制企业其他贷款及垫款", "Nonfinancial Corporate Business; Other Loans and Advances; Liability"),
  ...pair("S11_2", "FL113169005", "FA113169005", "美国非金融非公司制企业其他贷款及垫款", "Nonfinancial Noncorporate Business; Other Loans and Advances; Liability"),
  ...pair("S1M", "FL153165105", "FA153165105", "美国居民及非营利机构一至四户住宅抵押贷款", "Households and Nonprofit Organizations; One-to-Four-Family Residential Mortgages; Liability"),
  ...pair("S1M", "FL153166000", "FA153166000", "美国居民及非营利机构消费信贷", "Households and Nonprofit Organizations; Consumer Credit; Liability"),
  ...pair("F4_5c", "FL893065505", "FA893065505", "美国商业房地产抵押贷款（全体部门合计）", "All Sectors; Commercial Mortgages"),
  ...pair("F4_5c", "FL163165505", "FA163165505", "美国非营利机构商业房地产抵押贷款", "Nonprofit Organizations; Commercial Mortgages; Liability"),
  ...pair("F4_5c", "FL103165505", "FA103165505", "美国非金融公司制企业商业房地产抵押贷款", "Nonfinancial Corporate Business; Commercial Mortgages; Liability"),
  ...pair("F4_5c", "FL113165505", "FA113165505", "美国非金融非公司制企业商业房地产抵押贷款", "Nonfinancial Noncorporate Business; Commercial Mortgages; Liability"),
  ...assets("S122_1_s", "FL764035005", "LM764022005", "美国特许存款机构", "U.S.-Chartered Depository Institutions"),
  ...assets("S122_2_s", "FL754035005", "LM754022005", "在美外国银行机构", "Foreign Banking Offices in U.S."),
  ...assets("S122_3_s", "FL744035003", "LM744022003", "美国属地银行", "Banks in U.S.-Affiliated Areas"),
  ...assets("S122_4_s", "FL474035005", "LM474022005", "美国信用合作社", "Credit Unions"),
  ...assets("S125s2_1_s", "FL614035005", "LM613063003", "美国金融公司", "Finance Companies", "Loans", "Corporate and Foreign Bonds"),
  ...assets("S1281_s", "FL544035005", "LM544022005", "美国寿险公司", "Life Insurance Companies"),
  ...assets("S1282_1_s", "FL514035005", "LM514022005", "美国产险公司", "Property-Casualty Insurance Companies"),
  ...assets("S125s1_3_s", "FL674035005", "FL674022005", "美国ABS发行机构", "Issuers of Asset-Backed Securities"),
  ...assets("S124_4_s", "FL643065075", "LM644022075", "美国抵押贷款REITs", "Mortgage Real Estate Investment Trusts", "Mortgages"),
  ...assets("S124_8_s", "FL443067205", "FL443063000", "美国私人债务基金", "Private Debt Funds", "Private Credit Loans (Cost Basis)", "Corporate and Foreign Bonds"),
  z1("FL443067200", "S124_8_s", "美国私人债务基金对国内企业私人信贷余额", "Private Debt Funds; Private Credit Loans to Domestic Sectors; Asset (Cost Basis), Level", holders),
  z1("FL454041005", "S124_5_s", "美国BDC持有贷款余额", "Business Development Companies; Loans; Asset, Level", holders),
  z1("FL453067203", "S124_5_s", "美国BDC持有私人信贷贷款余额", "Business Development Companies; Private Credit Loans; Asset, Level", holders),
  z1("FL453069803", "S124_5_s", "美国BDC持有银团贷款余额", "Business Development Companies; Other Loans and Advances (Syndicated Loans); Asset, Level", holders),
  z1("FA106060005", "S11_1_t", "美国非金融公司制企业税前利润（未作存货估值与资本消耗调整，季调年率）", "Nonfinancial Corporate Business; Corporate Profits before Tax excluding IVA and CCAdj", "企业利润", "SAAR"),
];

const stockAliases: Record<string, string> = {
  LA154104005: "CMDEBT",
  LA144104005: "TBSDODNS",
  LA104104005: "BCNSDODNS",
};

export function equivalentZ1FredId(id: string) {
  return stockAliases[id] ?? `BOGZ1${id}Q`;
}

export const PRIVATE_CREDIT_FRED_SERIES = [
  { id: "TCMILBSNNB", zh: "美国非金融非公司制企业债务余额", en: "Nonfinancial Noncorporate Business; Debt Securities and Loans; Liability, Level", group: sector, unit: "百万美元", unitEn: "Millions of U.S. Dollars", basis: "NSA", start: "1945-10-01" },
  { id: "BOGZ1FA114104005Q", zh: "美国非金融非公司制企业债务净融资", en: "Nonfinancial Noncorporate Business; Debt Securities and Loans; Liability, Transactions", group: sector, unit: "百万美元", unitEn: "Millions of U.S. Dollars", basis: "SAAR", start: "1946-10-01" },
  { id: "DRCRELEXFACBS", zh: "美国商业房地产贷款拖欠率（不含农地）", en: "Delinquency Rate on Commercial Real Estate Loans (Excluding Farmland), Booked in Domestic Offices, All Commercial Banks", group: auxiliary, unit: "%", unitEn: "Percent", basis: "SA", start: "1991-01-01" },
  { id: "DRSDCILM", zh: "SLOOS 工商业贷款需求增强净比例（大中企业）", en: "Net Percentage of Domestic Banks Reporting Stronger Demand for Commercial and Industrial Loans From Large and Middle-Market Firms", group: auxiliary, unit: "%", unitEn: "Percent", basis: "NSA", start: "1991-10-01" },
].map(row => ({ ...row, code: `sched_fred_${row.id}`, url: `https://fred.stlouisfed.org/series/${row.id}` }));

const groupByKey = new Map<string, string>([
  ...Z1_PRIVATE_CREDIT_SERIES.map(row => [`mds:${row.code}`, row.group] as const),
  ...Z1_PRIVATE_CREDIT_SERIES.map(row => [`fred:${equivalentZ1FredId(row.id)}`, row.group] as const),
  ...PRIVATE_CREDIT_FRED_SERIES.map(row => [`fred:${row.id}`, row.group] as const),
]);

export function privateCreditPlacement(key: string): { category: "国民经济" | "金融条件与银行"; subgroup: string } | null {
  const subgroup = groupByKey.get(key);
  return subgroup ? { category: subgroup === "企业利润" ? "国民经济" : "金融条件与银行", subgroup } : null;
}

export function privateCreditFredPackage(id: string) {
  if (id === "DRCRELEXFACBS") return "us.frb.chargeoff_delinquency";
  if (id === "DRSDCILM") return "us.frb.sloos";
  return Z1_PACKAGE_ID;
}
