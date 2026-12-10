import assert from "node:assert/strict";
import test from "node:test";
import { parseTradingEconomicsCaixinCompositePmiPage } from "./parseCaixinCompositePmiPage";

function descriptionHtml(sentence: string): string {
  return `<div id="description" style="line-height: 1.45em;">${sentence}<span class='source-present'>source: <a class='source-name' target='_blank' href='https://www.pmi.spglobal.com/public'>S&amp;P Global</a></span></h2></div>`;
}

test("parses China General Composite PMI narrative", () => {
  const html = descriptionHtml(
    "The RatingDog China General Composite PMI edged down to 52.0 in October 2026 from 52.4 in the previous month, marking its lowest reading since July.",
  );
  const parsed = parseTradingEconomicsCaixinCompositePmiPage(html);
  assert.equal(parsed.headline.value, 52.0);
  assert.equal(parsed.headline.referenceText, "October 2026");
  assert.equal(parsed.headline.obsDate.toISOString(), "2026-10-01T00:00:00.000Z");
});

test("throws when composite narrative is missing", () => {
  const html = descriptionHtml("China General Services PMI declined to 50.8 in October 2026.");
  assert.throws(() => parseTradingEconomicsCaixinCompositePmiPage(html));
});

test("parses the publisher name after China's possessive", () => {
  const parsed = parseTradingEconomicsCaixinCompositePmiPage(descriptionHtml(
    "China’s RatingDog General Composite PMI edged up to 52.3 in November 2026 from October’s three-month low of 52.0.",
  ));
  assert.equal(parsed.headline.value, 52.3);
  assert.equal(parsed.headline.obsDate.toISOString(), "2026-11-01T00:00:00.000Z");
});
