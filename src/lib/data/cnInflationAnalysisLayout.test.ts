import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE,
  BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE,
  BUILTIN_CN_INFLATION_TEMPLATES,
} from "./cnInflationAnalysisLayout";

const OCCUPIED_BY_OVERVIEW = new Set([
  "mds:nbs_cn_cpi_headline_yoy",
  "mds:nbs_cn_ppi_headline_yoy",
]);

test("registers overview, pass-through, and MoM matrix China inflation templates", () => {
  assert.deepEqual(
    BUILTIN_CN_INFLATION_TEMPLATES.map((template) => template.id),
    [
      "builtin-cn-inflation-overview",
      "builtin-cn-inflation-pass-through",
      "builtin-cn-inflation-subitems",
    ],
  );
  for (const template of BUILTIN_CN_INFLATION_TEMPLATES.filter((t) => t.layoutMode === 4)) {
    assert.equal(template.folderId, "folder-builtin-cn-inflation");
    assert.deepEqual(Object.keys(template.chartIntroNotes ?? {}).sort(), ["0", "1", "2", "3"]);
    const occupied = new Set(
      Object.values(template.slotAssignment).filter((slot): slot is number => slot !== null),
    );
    assert.deepEqual([...occupied].sort(), [0, 1, 2, 3]);
  }
});

test("subitems template is a self-fetching cnCpiMomMatrix slot", () => {
  const sub = BUILTIN_CN_INFLATION_TEMPLATES.find((t) => t.id === "builtin-cn-inflation-subitems");
  assert.ok(sub);
  assert.equal(sub!.layoutMode, 1);
  assert.deepEqual(sub!.selectedKeys, []);
  assert.equal(sub!.displayConfig?.slotModes?.[0], "cnCpiMomMatrix");
});

test("keeps cross-template mds keys unique and avoids Overview headline YoY", () => {
  const overviewKeys = new Set(
    BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE.selectedKeys.filter((key) => key.startsWith("mds:")),
  );
  const duplicates = BUILTIN_CN_INFLATION_PASS_THROUGH_TEMPLATE.selectedKeys.filter((key) =>
    overviewKeys.has(key),
  );
  assert.deepEqual(duplicates, []);

  for (const template of BUILTIN_CN_INFLATION_TEMPLATES) {
    for (const key of template.selectedKeys) {
      assert.equal(OCCUPIED_BY_OVERVIEW.has(key), false, `must not reuse ${key}`);
    }
  }
});

test("overview uses food vs core as L0 and bars for MoM panels", () => {
  assert.equal(
    BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE.slotAssignment["mds:nbs_cn_cpi_food_tobacco_yoy"],
    0,
  );
  assert.equal(BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE.slotAssignment["mds:nbs_cn_cpi_core_yoy"], 0);
  assert.equal(
    BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE.seriesVisualMap["mds:nbs_cn_cpi_food_tobacco_mom"]
      ?.chartType,
    "bar",
  );
  assert.equal(
    BUILTIN_CN_INFLATION_OVERVIEW_TEMPLATE.seriesVisualMap["mds:nbs_cn_cpi_core_mom"]?.chartType,
    "bar",
  );
});
