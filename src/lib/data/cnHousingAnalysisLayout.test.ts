import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE,
  BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE,
  BUILTIN_CN_HOUSING_TEMPLATES,
  CN_HOUSING_ACTIVITY_SERIES,
  CN_HOUSING_PRICE_FINANCE_SERIES,
} from "./cnHousingAnalysisLayout";

/** 已被其他中国内置模板占用，本维度不得复用 */
const OCCUPIED_ELSEWHERE = new Set([
  "mds:nbs_cn_realestate_4035448cce98117aa2", // Overview 开发投资
  "mds:nbs_cn_realestate_c90d590dd6f930c528", // 消费 销售额总项
  "mds:nbs_cn_realestate_2175047f5c92028793", // 消费 个人按揭
  "mds:pbc_cn_household_medium_long_loan_cumulative", // 消费 中长贷
  "mds:pbc_cn_lpr_1y",
  "mds:pbc_cn_lpr_5y",
]);

test("registers two China housing templates with four panels each", () => {
  assert.deepEqual(
    BUILTIN_CN_HOUSING_TEMPLATES.map((template) => template.id),
    ["builtin-cn-housing-activity", "builtin-cn-housing-price-finance"],
  );
  for (const template of BUILTIN_CN_HOUSING_TEMPLATES) {
    assert.equal(template.folderId, "folder-builtin-cn-housing");
    assert.equal(template.layoutMode, 4);
    assert.deepEqual(Object.keys(template.chartIntroNotes ?? {}).sort(), ["0", "1", "2", "3"]);
    const occupied = new Set(
      Object.values(template.slotAssignment).filter((slot): slot is number => slot !== null),
    );
    assert.deepEqual([...occupied].sort(), [0, 1, 2, 3]);
  }
  assert.equal(CN_HOUSING_ACTIVITY_SERIES.length, 6);
  assert.equal(CN_HOUSING_PRICE_FINANCE_SERIES.length, 6);
});

test("keeps cross-template mds keys unique and avoids Overview/消费/金融 occupied keys", () => {
  const activityKeys = new Set(BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE.selectedKeys);
  const duplicates = BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE.selectedKeys.filter((key) =>
    activityKeys.has(key),
  );
  assert.deepEqual(duplicates, []);

  for (const template of BUILTIN_CN_HOUSING_TEMPLATES) {
    for (const key of template.selectedKeys) {
      assert.equal(OCCUPIED_ELSEWHERE.has(key), false, `must not reuse ${key}`);
      assert.ok(key.startsWith("mds:nbs_cn_realestate_"), `unexpected key ${key}`);
    }
  }
});

test("activity uses residential starts/sales and price template uses Beijing indices", () => {
  assert.equal(
    BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE.slotAssignment[
      "mds:nbs_cn_realestate_4dc0aeb5a790ea08ca"
    ],
    0,
  );
  assert.equal(
    BUILTIN_CN_HOUSING_ACTIVITY_TEMPLATE.slotAssignment[
      "mds:nbs_cn_realestate_a4edc57797d2680480"
    ],
    1,
  );
  assert.equal(
    BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE.slotAssignment[
      "mds:nbs_cn_realestate_b576ba2d58e8f37874"
    ],
    0,
  );
  assert.equal(
    BUILTIN_CN_HOUSING_PRICE_FINANCE_TEMPLATE.slotAssignment[
      "mds:nbs_cn_realestate_c910eedcf7b84bd059"
    ],
    0,
  );
});
