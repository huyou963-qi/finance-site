import assert from "node:assert/strict";
import test from "node:test";
import {
  CN_CPI_MOM_MATRIX_ROWS,
  CN_CPI_MOM_MATRIX_SERIES_KEYS,
  cnCpiBaseWeightForComponent,
  cnCpiMomKey,
  cnCpiYoyKey,
} from "./cnCpiMomMatrixCatalog";

test("China CPI MoM matrix covers official headline, eight categories, and structure rows", () => {
  assert.equal(CN_CPI_MOM_MATRIX_ROWS[0]?.component, "headline");
  assert.equal(CN_CPI_MOM_MATRIX_ROWS.some((r) => r.component === "food_tobacco"), true);
  assert.equal(CN_CPI_MOM_MATRIX_ROWS.some((r) => r.component === "core"), true);
  assert.equal(CN_CPI_MOM_MATRIX_ROWS.length, 13);
  assert.equal(CN_CPI_MOM_MATRIX_SERIES_KEYS.length, 26);
  assert.equal(cnCpiMomKey("headline"), "mds:nbs_cn_cpi_headline_mom");
  assert.equal(cnCpiYoyKey("core"), "mds:nbs_cn_cpi_core_yoy");
});

test("matrix weight column uses official 2025 base weights where published", () => {
  assert.equal(cnCpiBaseWeightForComponent("headline"), 100);
  assert.equal(cnCpiBaseWeightForComponent("food_tobacco"), 29.5);
  assert.equal(cnCpiBaseWeightForComponent("other"), 2.9);
  assert.equal(cnCpiBaseWeightForComponent("non_food"), null);
  assert.equal(cnCpiBaseWeightForComponent("core"), null);
});
