import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE,
  BUILTIN_CN_CONSUMPTION_TEMPLATE_IDS,
  CN_CONSUMPTION_CAPACITY_SERIES,
  CN_CONSUMPTION_SPENDING_SERIES,
} from "./cnConsumptionAnalysisLayout";

test("中国消费两套模板各 4 图且跨模板 key 零重复", () => {
  assert.deepEqual(BUILTIN_CN_CONSUMPTION_TEMPLATE_IDS, [
    "builtin-cn-consumption-spending",
    "builtin-cn-consumption-capacity",
  ]);
  assert.equal(BUILTIN_CN_CONSUMPTION_SPENDING_TEMPLATE.layoutMode, 4);
  assert.equal(BUILTIN_CN_CONSUMPTION_CAPACITY_TEMPLATE.layoutMode, 4);
  assert.equal(CN_CONSUMPTION_SPENDING_SERIES.length, 8);
  assert.equal(CN_CONSUMPTION_CAPACITY_SERIES.length, 5);

  const spending = new Set(CN_CONSUMPTION_SPENDING_SERIES.map((r) => r.virtualKey));
  const capacity = new Set(CN_CONSUMPTION_CAPACITY_SERIES.map((r) => r.virtualKey));
  for (const key of capacity) assert.equal(spending.has(key), false);
  assert.equal(spending.has("mds:nbs_cn_retail_h_yoy"), false);
});
