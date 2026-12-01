import assert from "node:assert/strict";
import test from "node:test";
import {
  CN_CPI_BASE_WEIGHT_EIGHT_CATEGORY_KEYS,
  CN_CPI_BASE_WEIGHT_KEYS,
  CN_CPI_BASE_WEIGHT_SNAPSHOT,
  cnCpiBaseWeightObsDate,
  cnCpiBaseWeightValue,
  nbsCpiBaseWeightCode,
} from "./baseWeights";

test("2025 base weights: eight categories sum to 100 and codes are stable", () => {
  const sum = CN_CPI_BASE_WEIGHT_EIGHT_CATEGORY_KEYS.reduce(
    (acc, key) => acc + CN_CPI_BASE_WEIGHT_SNAPSHOT.weights[key]!.weight,
    0,
  );
  assert.ok(Math.abs(sum - 100) < 1e-9, `eight-category sum=${sum}`);
  assert.equal(cnCpiBaseWeightValue("headline"), 100);
  assert.equal(cnCpiBaseWeightValue("food_tobacco"), 29.5);
  assert.equal(cnCpiBaseWeightValue("core"), null);
  assert.equal(nbsCpiBaseWeightCode("clothing"), "nbs_cn_cpi_clothing_base_weight");
  assert.equal(cnCpiBaseWeightObsDate().toISOString().slice(0, 10), "2025-01-01");
  assert.ok(CN_CPI_BASE_WEIGHT_KEYS.includes("pork"));
  assert.ok(CN_CPI_BASE_WEIGHT_SNAPSHOT.sourceUrl.includes("stats.gov.cn"));
});
