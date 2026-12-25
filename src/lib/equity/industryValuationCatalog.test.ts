import assert from "node:assert/strict";
import test from "node:test";
import { loadEnglishText } from "@/i18n/text/en";
import { GICS_SECTORS } from "./gicsCatalog";
import { GICS_INDUSTRIES, GICS_SUB_INDUSTRIES } from "./gicsIndustryCatalog";
import {
  GICS_INDUSTRY_NAME_ZH,
  GICS_SUB_INDUSTRY_NAME_ZH,
  INDUSTRY_DEFAULT_VALUATION,
  SUB_INDUSTRY_VALUATION_OVERRIDES,
  VALUATION_ARCHETYPES,
  buildStockDataValuationHref,
  listStaticIndustryValuationNodes,
  resolveIndustryValuation,
  resolveSubIndustryValuation,
} from "./industryValuationCatalog";
import { getIndicator } from "./stockData/indicatorRegistry";
import { systemTemplates } from "./stockData/templates";

test("all 74 GICS industries and 163 sub-industries have Chinese translations and valid valuation guides", () => {
  assert.equal(GICS_INDUSTRIES.length, 74);
  assert.equal(GICS_SUB_INDUSTRIES.length, 163);

  for (const ind of GICS_INDUSTRIES) {
    assert.ok(GICS_INDUSTRY_NAME_ZH[ind.code]?.trim(), `missing Chinese name for industry ${ind.code} ${ind.nameEn}`);
    const guide = resolveIndustryValuation(ind.code);
    assert.equal(guide.isOverridden, false);
    assert.ok(guide.archetype.primaryMethod.length > 0);
  }

  for (const sub of GICS_SUB_INDUSTRIES) {
    assert.ok(
      GICS_SUB_INDUSTRY_NAME_ZH[sub.subIndustryCode]?.trim(),
      `missing Chinese name for sub-industry ${sub.subIndustryCode} ${sub.subIndustry}`,
    );
    const guide = resolveSubIndustryValuation(sub.industryCode, sub.subIndustryCode);
    assert.equal(guide.isOverridden, Boolean(SUB_INDUSTRY_VALUATION_OVERRIDES[sub.subIndustryCode]));
  }

  for (const code of Object.keys(SUB_INDUSTRY_VALUATION_OVERRIDES)) {
    assert.ok(
      GICS_SUB_INDUSTRIES.some((s) => s.subIndustryCode === code),
      `unknown override subIndustryCode: ${code}`,
    );
  }
});

test("every valuation archetype maps to an existing StockData system template and registered snapshot indicators", () => {
  let seq = 0;
  const templates = systemTemplates(() => `k${++seq}`);
  const byTemplateId = new Map(templates.map((t) => [t.id, t]));

  for (const arch of VALUATION_ARCHETYPES) {
    const tpl = byTemplateId.get(arch.templateId);
    assert.ok(tpl, `missing system template ${arch.templateId}`);
    assert.equal(tpl.name, arch.templateName);
    assert.ok(tpl.columns.length >= 8, `${arch.templateId} should have comprehensive tracking columns`);
    for (const m of arch.snapshotMetrics) {
      assert.ok(getIndicator(m.indicatorId), `unregistered snapshot indicator ${m.indicatorId}`);
    }
  }
});

test("listStaticIndustryValuationNodes covers all 11 sectors and generates deep-link URLs to /equity/data", () => {
  const all = listStaticIndustryValuationNodes();
  assert.equal(all.length, 74);
  const subTotal = all.reduce((sum, ind) => sum + ind.subIndustries.length, 0);
  assert.equal(subTotal, 163);

  for (const sector of GICS_SECTORS) {
    const sectorNodes = listStaticIndustryValuationNodes(sector);
    assert.ok(sectorNodes.length > 0, `no industries for ${sector}`);
  }

  const insurance = all.find((n) => n.code === "403010")!;
  assert.equal(insurance.valuation.archetype.id, "insurer-pb");
  assert.equal(
    insurance.stockDataHref,
    buildStockDataValuationHref("industry:403010", "sys:val-insurer-pb"),
  );
  const brokers = insurance.subIndustries.find((s) => s.code === "40301010")!;
  assert.equal(brokers.valuation.isOverridden, true);
  assert.equal(brokers.valuation.archetype.id, "cap-markets");
  assert.equal(
    brokers.stockDataHref,
    "/equity/data?pool=subindustry%3A40301010&template=sys%3Aval-cap-markets",
  );
});

test("all valuation archetype texts and industry notes have English dictionary translations", async () => {
  const dict = await loadEnglishText();
  const cjk = /[\u3400-\u9fff]/;
  const missing: string[] = [];
  const check = (text: string | null | undefined) => {
    if (!text || !cjk.test(text)) return;
    if (!(text in dict)) missing.push(text);
  };

  for (const arch of VALUATION_ARCHETYPES) {
    check(arch.name);
    check(arch.templateName);
    check(arch.badge);
    check(arch.primaryMethod);
    check(arch.secondaryMethod);
    check(arch.rationale);
    check(arch.pitfalls);
    for (const d of arch.keyDrivers) check(d);
    for (const m of arch.snapshotMetrics) check(m.shortLabel);
  }
  for (const v of Object.values(INDUSTRY_DEFAULT_VALUATION)) check(v.note);
  for (const ov of Object.values(SUB_INDUSTRY_VALUATION_OVERRIDES)) check(ov.overrideNote);

  assert.deepEqual(missing, []);
});
