import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHeadquarters,
  COMPANY_PROFILE_TTL_MS,
  formatFiscalYearEnd,
  isProfileFresh,
  mergeCompanyProfile,
  parseRange52w,
  sanitizeHttpUrl,
} from "./stockOverview";
import {
  eastmoneyCodeCandidates,
  eastmoneySuffixOrder,
  splitTextChunks,
} from "./eastmoneyProfile";
import { normalizeYahooSymbol, parseYahooQuoteSummary } from "./yahooProfile";

test("sanitizeHttpUrl allows safe http/https and prefixes bare domains", () => {
  assert.equal(sanitizeHttpUrl("https://www.interactivebrokers.com"), "https://www.interactivebrokers.com/");
  assert.equal(sanitizeHttpUrl("www.apple.com"), "https://www.apple.com/");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeHttpUrl("https://user:pass@example.com"), null);
  assert.equal(sanitizeHttpUrl("--"), null);
  assert.equal(sanitizeHttpUrl(""), null);
});

test("parseRange52w parses and orders low/high bounds", () => {
  assert.deepEqual(parseRange52w("63.02-98.75"), { low: 63.02, high: 98.75 });
  assert.deepEqual(parseRange52w("98.75 - 63.02"), { low: 63.02, high: 98.75 });
  assert.equal(parseRange52w("invalid"), null);
  assert.equal(parseRange52w("0-10"), null);
});

test("formatFiscalYearEnd normalizes SEC MMDD and Eastmoney MM-DD", () => {
  assert.equal(formatFiscalYearEnd("1231"), "12-31");
  assert.equal(formatFiscalYearEnd("09-30"), "09-30");
  assert.equal(formatFiscalYearEnd("bad"), null);
});

test("isProfileFresh checks TTL and presence of substantive fields", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  assert.equal(isProfileFresh(null, now), false);
  assert.equal(
    isProfileFresh({ version: 1, fetchedAt: "2026-12-20T00:00:00Z" }, now),
    false,
  );
  assert.equal(
    isProfileFresh(
      { version: 1, fetchedAt: "2026-12-20T00:00:00Z", descriptionEn: "Brokerage" },
      now,
    ),
    true,
  );
  assert.equal(
    isProfileFresh(
      {
        version: 1,
        fetchedAt: new Date(now - COMPANY_PROFILE_TTL_MS - 1000).toISOString(),
        descriptionEn: "Brokerage",
      },
      now,
    ),
    false,
  );
});

test("mergeCompanyProfile prioritizes Eastmoney CN profile and preserves existing cache on partial failures", () => {
  const merged = mergeCompanyProfile(null, {
    fmp: {
      symbol: "IBKR",
      companyName: "Interactive Brokers Group, Inc.",
      description: "Electronic brokerage globally.",
      ceo: "Milan Galik",
      fullTimeEmployees: 3283,
      ipoDate: "2007-05-04",
      exchange: "NASDAQ",
      exchangeFullName: "NASDAQ Global Select",
      currency: "USD",
      website: "https://www.interactivebrokers.com",
      address: "One Pickwick Plaza",
      city: "Greenwich",
      state: "CT",
      country: "US",
      beta: 1.36,
      lastDividend: 0.405,
      range: "63.02-98.75",
    },
    sec: {
      cik: "0001381197",
      name: "Interactive Brokers Group, Inc.",
      entityType: "operating",
      sic: "6211",
      sicDescription: "Security Brokers, Dealers & Flotation Companies",
      fiscalYearEnd: "1231",
      stateOfIncorporation: "DE",
      category: "Large accelerated filer",
      ein: "300390693",
      tickers: ["IBKR"],
      exchanges: ["Nasdaq"],
      website: null,
      investorWebsite: null,
      phone: "203-618-5800",
      businessAddress: null,
      formerNames: [],
    },
    eastmoney: {
      fullCode: "IBKR.O",
      shortNameZh: "盈透证券",
      nameZh: "盈透证券集团公司",
      descriptionZh: "盈透证券集团公司开展电子经纪业务。",
      chairman: "Thomas Peterffy",
      foundedDate: "1977",
      industryZh: "特殊金融服务",
    },
    nowIso: "2026-12-25T12:00:00Z",
  });

  assert.equal(merged.nameZh, "盈透证券集团公司");
  assert.equal(merged.shortNameZh, "盈透证券");
  assert.equal(merged.descriptionZh, "盈透证券集团公司开展电子经纪业务。");
  assert.equal(merged.descriptionZhSource, "eastmoney");
  assert.equal(merged.descriptionEn, "Electronic brokerage globally.");
  assert.equal(merged.sic, "6211");
  assert.equal(merged.fiscalYearEnd, "12-31");
  assert.equal(merged.headquarters, "One Pickwick Plaza, Greenwich, CT, US");

  // 后续只拿到 SEC、FMP 和东方财富都失败时，保留已有缓存值不清空
  const partial = mergeCompanyProfile(merged, {
    fmp: null,
    sec: null,
    eastmoney: null,
    nowIso: "2026-12-26T00:00:00Z",
  });
  assert.equal(partial.descriptionZh, merged.descriptionZh);
  assert.equal(partial.descriptionEn, merged.descriptionEn);
  assert.equal(partial.ceo, "Milan Galik");
  assert.equal(partial.sic, "6211");
});

test("mergeCompanyProfile uses translatedDescriptionZh fallback when Eastmoney lacks description", () => {
  const merged = mergeCompanyProfile(null, {
    fmp: { symbol: "TEST", description: "Test company operates widgets." },
    sec: null,
    eastmoney: null,
    translatedDescriptionZh: "测试公司经营小部件业务。",
  });
  assert.equal(merged.descriptionZh, "测试公司经营小部件业务。");
  assert.equal(merged.descriptionZhSource, "translate");
});

test("buildHeadquarters falls back from FMP to SEC to Eastmoney", () => {
  assert.equal(
    buildHeadquarters(
      null,
      {
        cik: "0000000001",
        name: null,
        entityType: null,
        sic: null,
        sicDescription: null,
        fiscalYearEnd: null,
        stateOfIncorporation: null,
        category: null,
        ein: null,
        tickers: [],
        exchanges: [],
        website: null,
        investorWebsite: null,
        phone: null,
        businessAddress: {
          street1: "1 Main St",
          street2: null,
          city: "New York",
          stateOrCountry: "NY",
          zipCode: "10001",
        },
        formerNames: [],
      },
      null,
    ),
    "1 Main St, New York, NY, 10001",
  );
  assert.equal(
    buildHeadquarters(null, null, { fullCode: "X.N", officeAddress: "270 Park Ave" }),
    "270 Park Ave",
  );
});

test("eastmoney helpers order suffixes by exchange and split long text chunks", () => {
  assert.deepEqual(eastmoneySuffixOrder("NYSE"), ["N", "O", "A"]);
  assert.deepEqual(eastmoneySuffixOrder("NASDAQ Global Select"), ["O", "N", "A"]);
  assert.equal(eastmoneyCodeCandidates("BRK-B", "NYSE")[0], "BRK_B.N");

  const chunks = splitTextChunks("First sentence. Second sentence. Third sentence.", 25);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0], "First sentence.");
});

test("parseYahooQuoteSummary extracts English description, CEO, beta, and 52w range", () => {
  assert.equal(normalizeYahooSymbol("BRK.B"), "BRK-B");
  const parsed = parseYahooQuoteSummary("SOFI", {
    quoteSummary: {
      result: [
        {
          assetProfile: {
            longBusinessSummary: "SoFi Technologies provides digital financial services.",
            sector: "Financial Services",
            industry: "Credit Services",
            fullTimeEmployees: 6100,
            website: "https://www.sofi.com",
            address1: "234 1st Street",
            city: "San Francisco",
            state: "CA",
            country: "United States",
            companyOfficers: [
              { name: "Mr. Anthony J.  Noto", title: "CEO & Director" },
            ],
          },
          summaryDetail: {
            beta: { raw: 2.283 },
            dividendRate: { raw: 0.5 },
            fiftyTwoWeekLow: { raw: 11.7 },
            fiftyTwoWeekHigh: { raw: 29.86 },
          },
          price: {
            longName: "SoFi Technologies, Inc.",
            exchangeName: "NasdaqGS",
            currency: "USD",
            marketCap: { raw: 17339146240 },
            quoteType: "EQUITY",
          },
        },
      ],
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.description, "SoFi Technologies provides digital financial services.");
  assert.equal(parsed.ceo, "Mr. Anthony J. Noto");
  assert.equal(parsed.exchange, "NASDAQ");
  assert.equal(parsed.range, "11.7-29.86");
  assert.equal(parsed.beta, 2.283);

  const merged = mergeCompanyProfile(null, {
    fmp: null,
    yahoo: parsed,
    sec: null,
    eastmoney: null,
  });
  assert.equal(merged.descriptionEn, "SoFi Technologies provides digital financial services.");
  assert.equal(merged.ceo, "Mr. Anthony J. Noto");
  assert.equal(merged.beta, 2.283);
  assert.equal(merged.range52w, "11.7-29.86");
});
