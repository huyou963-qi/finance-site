import type { ReleasePackageDef } from "../releasePackageTypes";
import { PHASE2_DEBTCAP_BIS_CODES } from "../phase2SeedCatalog";
import { probePkg } from "./helpers";

/** debtcap 按 BIS 数据流分组：leverage* → WS_TC，debt_service → WS_DSR */
const DEBTCAP_LEVERAGE_CODES: string[] = PHASE2_DEBTCAP_BIS_CODES.filter((c) =>
  c.includes("_leverage"),
);

const DEBTCAP_DSR_CODES: string[] = PHASE2_DEBTCAP_BIS_CODES.filter((c) =>
  c.includes("_debt_service"),
);

export const INTL_RELEASE_PACKAGES: readonly ReleasePackageDef[] = [
  probePkg("intl.wgc.gold_price", "黄金现货（世界黄金协会 LBMA 金价）", {
    labelEn: "LBMA Gold Price (World Gold Council)",
    countryCode: "GB",
    agencyId: "intl-wgc",
    granularity: "DAILY",
    intervalHours: 24,
    sortOrder: 205,
    members: { instrumentCodes: ["wgc_gold_price_usd"] },
  }),
  probePkg("intl.bis.total_credit", "BIS 总信贷（杠杆率 / %GDP）", {
    labelEn: "BIS Total Credit Statistics",
    countryCode: "CH",
    agencyId: "intl-bis",
    granularity: "QUARTERLY",
    intervalHours: 72,
    sortOrder: 240,
    members: { instrumentCodes: DEBTCAP_LEVERAGE_CODES },
  }),
  probePkg("intl.bis.dsr", "BIS 偿债率", {
    labelEn: "BIS Debt Service Ratios",
    countryCode: "CH",
    agencyId: "intl-bis",
    granularity: "QUARTERLY",
    intervalHours: 72,
    sortOrder: 241,
    members: { instrumentCodes: DEBTCAP_DSR_CODES },
  }),
  probePkg("intl.cftc.disaggregated_combined", "CFTC 分项持仓（期货与期权合并）", {
    labelEn: "CFTC Disaggregated Futures-and-Options Combined",
    agencyId: "us-cftc",
    granularity: "WEEKLY",
    intervalHours: 168,
    sortOrder: 242,
    members: { instrumentCodes: ["goldov_c06_mm_net"] },
  }),
  probePkg("intl.imf.international_liquidity_gold", "IMF 国际流动性：全球官方黄金储备", {
    labelEn: "IMF International Liquidity: World Gold Reserves Volume",
    countryCode: "IM",
    agencyId: "intl-imf",
    granularity: "MONTHLY",
    intervalHours: 72,
    sortOrder: 243,
    members: {
      instrumentCodes: ["goldov_c24_global_reserve_tons"],
    },
  }),
];
