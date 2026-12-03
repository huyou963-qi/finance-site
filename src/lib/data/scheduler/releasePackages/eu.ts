import type { ReleasePackageDef } from "../releasePackageTypes";
import { EURO_COMPOSITE_PMI_INSTRUMENT_CODE } from "../tradingEconomicsIndicator/euroCompositePmiCatalog";
import {
  ECB_CORE_SERIES,
  ECB_KEY_RATE_PROBE_HOURS,
  EUROSTAT_CORE_SERIES,
  EUROSTAT_FAST_PROBE_HOURS,
  EUROSTAT_REVISION_PROBE_HOURS,
} from "../europeCore/catalog";
import { pkg, probePkg } from "./helpers";

export const EU_RELEASE_PACKAGES: readonly ReleasePackageDef[] = [
  probePkg("eu.eurostat.gdp", "欧洲季度GDP", {
    labelEn: "Eurostat Quarterly GDP",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "QUARTERLY", sortOrder: 40,
    intervalHours: EUROSTAT_REVISION_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.gdp").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.hicp", "欧洲HICP通胀", {
    labelEn: "Eurostat HICP Inflation",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 41,
    intervalHours: EUROSTAT_FAST_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.hicp").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.unemployment", "欧洲月度失业率", {
    labelEn: "Eurostat Monthly Unemployment",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 42,
    intervalHours: EUROSTAT_FAST_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.unemployment").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.eurostat.industrial_production", "欧洲工业生产", {
    labelEn: "Eurostat Industrial Production",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 43,
    intervalHours: EUROSTAT_REVISION_PROBE_HOURS,
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.industrial_production").map((series) => series.instrumentCode) },
  }),
  pkg("eu.eurostat.retail_trade", "欧洲零售销售量", {
    labelEn: "Eurostat Retail Trade Volume",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "MONTHLY", sortOrder: 44,
    calendar: { countryCodes: ["EU"], keywords: ["retail sales", "retail trade"] },
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.retail_trade").map((series) => series.instrumentCode) },
  }),
  pkg("eu.eurostat.government_debt", "欧洲季度政府债务", {
    labelEn: "Eurostat Quarterly Government Debt",
    countryCode: "EU", agencyId: "eu-eurostat", granularity: "QUARTERLY", sortOrder: 45,
    calendar: { countryCodes: ["EU"], keywords: ["government debt", "government debt to gdp"] },
    members: { instrumentCodes: EUROSTAT_CORE_SERIES.filter((series) => series.packageId === "eu.eurostat.government_debt").map((series) => series.instrumentCode) },
  }),
  probePkg("eu.ecb.key_rates", "ECB关键政策利率", {
    labelEn: "ECB Key Interest Rates",
    countryCode: "EU", agencyId: "eu-ecb", granularity: "DAILY", sortOrder: 46,
    intervalHours: ECB_KEY_RATE_PROBE_HOURS,
    members: { instrumentCodes: ECB_CORE_SERIES.filter((series) => series.packageId === "eu.ecb.key_rates").map((series) => series.instrumentCode) },
  }),
  pkg("eu.ecb.monetary_aggregates", "ECB货币总量", {
    labelEn: "ECB Monetary Aggregates",
    countryCode: "EU", agencyId: "eu-ecb", granularity: "MONTHLY", sortOrder: 47,
    calendar: { countryCodes: ["EU"], keywords: ["money supply m3", "m3 money supply"] },
    members: { instrumentCodes: ECB_CORE_SERIES.filter((series) => series.packageId === "eu.ecb.monetary_aggregates").map((series) => series.instrumentCode) },
  }),
  pkg("eu.spglobal.composite-pmi", "欧元区综合PMI", {
    labelEn: "Eurozone Composite PMI (S&P Global)",
    countryCode: "EU",
    granularity: "MONTHLY",
    sortOrder: 256,
    calendar: {
      countryCodes: ["EU"],
      keywords: [
        "s&p global composite pmi final",
        "eurozone composite pmi final",
        "s&p global composite pmi",
        "eurozone composite pmi",
      ],
      excludeKeywords: ["flash", "manufacturing", "services", "construction"],
    },
    members: {
      instrumentCodes: [EURO_COMPOSITE_PMI_INSTRUMENT_CODE],
    },
  }),
];
