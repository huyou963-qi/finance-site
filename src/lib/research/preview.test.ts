import assert from "node:assert/strict";
import { test } from "node:test";
import { researchReturnPath } from "@/lib/auth/researchReturn";
import { weeklyPercentMoves, weeklyTakeaways } from "./preview";

test("weekly previews pick only the opening takeaways and real percentage changes", () => {
  const markdown = [
    "# 本周综述", "## 核心结论", "- 利率回落", "2. 成交额改善", "## 深度分析", "- 全文里的专属段落",
  ].join("\n");
  assert.deepEqual(weeklyTakeaways(markdown, "本周结论"), ["本周结论", "利率回落", "成交额改善"]);
  assert.deepEqual(weeklyTakeaways("全文不含公开要点", "摘要"), ["摘要"]);
  assert.deepEqual(weeklyPercentMoves([{ label: "S&P", delta: "−1.2%" }, { label: "利差", delta: "12 bps" }]), [
    { label: "S&P", delta: "−1.2%", value: -1.2 },
  ]);
});

test("research sign-in returns to valid in-site content and keeps a selected date range", () => {
  assert.equal(researchReturnPath("/en/weekly?report=week-30&unrelated=1"), "/en/weekly?report=week-30");
  assert.equal(researchReturnPath("/articles/charts/template%3A0?startDate=2026-01-01&endDate=2026-01-31"),
    "/articles/charts/template%3A0?startDate=2026-01-01&endDate=2026-01-31");
  for (const path of ["//example.com", "https://example.com/weekly", "/\\example.com", "/articles/../admin", "/weekly/#top", "/articles/%2fadmin", "/admin"]) {
    assert.equal(researchReturnPath(path), null, path);
  }
});
