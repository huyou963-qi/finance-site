import assert from "node:assert/strict";
import test from "node:test";
import { CURATED_ETFS, CURATED_ETF_SYMBOLS, getCuratedEtf, searchCuratedEtfs } from "./etfCatalog";
import { BENCHMARK_ETF, isGicsSector, SECTOR_ETF_SYMBOLS } from "./gicsCatalog";
import { GICS_INDUSTRIES, GICS_SUB_INDUSTRIES } from "./gicsIndustryCatalog";

test("CURATED_ETFS has unique uppercase symbols and valid GICS taxonomy references", () => {
  const seen = new Set<string>();
  const industryNames = new Set(GICS_INDUSTRIES.map((i) => i.nameEn));
  const subIndustryNames = new Set(GICS_SUB_INDUSTRIES.map((s) => s.subIndustry));

  for (const etf of CURATED_ETFS) {
    assert.equal(etf.symbol, etf.symbol.trim().toUpperCase(), `symbol must be uppercase: ${etf.symbol}`);
    assert.equal(seen.has(etf.symbol), false, `duplicate ETF symbol: ${etf.symbol}`);
    seen.add(etf.symbol);
    assert.ok(etf.name.trim().length > 0, `${etf.symbol} missing name`);
    assert.ok(etf.nameZh.trim().length > 0, `${etf.symbol} missing nameZh`);
    if (etf.gicsSector != null) {
      assert.equal(isGicsSector(etf.gicsSector), true, `${etf.symbol} invalid gicsSector: ${etf.gicsSector}`);
    }
    if (etf.gicsIndustry != null) {
      assert.equal(industryNames.has(etf.gicsIndustry), true, `${etf.symbol} unknown gicsIndustry: ${etf.gicsIndustry}`);
    }
    if (etf.gicsSubIndustry != null) {
      assert.equal(subIndustryNames.has(etf.gicsSubIndustry), true, `${etf.symbol} unknown gicsSubIndustry: ${etf.gicsSubIndustry}`);
    }
  }

  // Must cover benchmark, all 11 GICS sector ETFs, and key thematic ETFs
  assert.ok(CURATED_ETF_SYMBOLS.includes(BENCHMARK_ETF));
  for (const sectorEtf of SECTOR_ETF_SYMBOLS) {
    assert.ok(CURATED_ETF_SYMBOLS.includes(sectorEtf), `missing sector ETF: ${sectorEtf}`);
  }
  for (const sym of ["QQQ", "IWM", "ITB", "XHB", "VNQ", "SMH", "SOXX", "KRE", "TLT", "GLD"]) {
    assert.ok(CURATED_ETF_SYMBOLS.includes(sym), `missing curated ETF: ${sym}`);
  }
});

test("searchCuratedEtfs supports symbol, Chinese aliases, and GICS sub-industry filtering", () => {
  assert.equal(getCuratedEtf("itb")?.symbol, "ITB");
  assert.equal(getCuratedEtf("xlre")?.gicsSector, "Real Estate");

  const homebuilders = searchCuratedEtfs({ gicsSubIndustry: "homebuilding" });
  assert.deepEqual(homebuilders.map((e) => e.symbol).sort(), ["ITB", "XHB"]);

  const byAlias = searchCuratedEtfs({ query: "住宅建筑" });
  assert.deepEqual(byAlias.map((e) => e.symbol).sort(), ["ITB", "XHB"]);

  const reits = searchCuratedEtfs({ gicsSector: "Real Estate" });
  assert.deepEqual(reits.map((e) => e.symbol).sort(), ["IYR", "VNQ", "XLRE"]);
});
