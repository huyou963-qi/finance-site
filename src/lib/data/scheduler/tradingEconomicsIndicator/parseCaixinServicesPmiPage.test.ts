import assert from "node:assert/strict";
import test from "node:test";
import { parseTradingEconomicsCaixinServicesPmiPage } from "./parseCaixinServicesPmiPage";

function descriptionHtml(sentence: string): string {
  return `<div id="description" style="line-height: 1.45em;">${sentence}<span class='source-present'>source: <a class='source-name' target='_blank' href='https://www.pmi.spglobal.com/public'>S&amp;P Global</a></span></h2></div>`;
}

test("parses China General Services PMI narrative", () => {
  const html = descriptionHtml(
    "The RatingDog China General Services PMI declined to 50.8 in October 2026 from September's three-month high of 51.6, falling below market expectations of 51.5.",
  );
  const parsed = parseTradingEconomicsCaixinServicesPmiPage(html);
  assert.equal(parsed.headline.value, 50.8);
  assert.equal(parsed.headline.referenceText, "October 2026");
  assert.equal(parsed.headline.obsDate.toISOString(), "2026-10-01T00:00:00.000Z");
});

test("throws when services narrative is missing", () => {
  const html = descriptionHtml("China Manufacturing PMI increased to 51.5 in August 2026.");
  assert.throws(() => parseTradingEconomicsCaixinServicesPmiPage(html));
});
