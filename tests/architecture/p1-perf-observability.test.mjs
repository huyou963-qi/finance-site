import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../..");
const source = (file) => readFileSync(file, "utf8");
const rel = (file) => relative(root, file).replace(/\\/g, "/");

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p);
  }
  return out;
}

test("API route handlers use structured logger instead of raw console.*", () => {
  const apiRoutes = walk(resolve(root, "src", "app", "api")).filter((f) => f.endsWith("route.ts"));
  const offenders = [];
  for (const file of apiRoutes) {
    const code = source(file);
    if (/\bconsole\.(log|info|warn|error)\s*\(/.test(code)) {
      offenders.push(rel(file));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `API routes calling raw console.* instead of @/lib/observability/logger: ${offenders.join(", ")}`,
  );
});

test("macro and stockData pages tree-shake ECharts and lazy-load heavy panels", () => {
  for (const chartFile of [
    "src/components/MacroChartPanel.tsx",
    "src/components/MacroChart.tsx",
  ]) {
    const code = source(resolve(root, chartFile));
    assert.doesNotMatch(code, /from\s+["']echarts-for-react["']/, `${chartFile} must use echarts-for-react/lib/core`);
    assert.match(code, /echarts-for-react\/lib\/core/);
    assert.match(code, /\bmacroEcharts\b/);
  }

  const macroSection = source(resolve(root, "src", "app", "macro", "MacroSection.tsx"));
  assert.match(macroSection, /dynamic\(\s*\(\)\s*=>\s*import\(["']@\/components\/macro\/MacroCalculationWorkbench["']\)/);

  const templateBrowser = source(resolve(root, "src", "components", "macro", "MacroSystemTemplateBrowser.tsx"));
  assert.match(templateBrowser, /dynamic\(\s*\(\)\s*=>\s*import\(["']@\/components\/macro\/MacroStructureFlowMap["']\)/);

  const stockDataWorkspace = source(resolve(root, "src", "components", "stockData", "StockDataWorkspace.tsx"));
  assert.match(stockDataWorkspace, /dynamic\(\s*\(\)\s*=>\s*import\(["']\.\/CellSeriesPanel["']\)/);
});

test("stockData query and researchMcp forecasts use canonical createBoundedCache", () => {
  for (const file of [
    "src/lib/equity/stockData/query.ts",
    "src/lib/researchMcp/forecasts.ts",
  ]) {
    const code = source(resolve(root, file));
    assert.match(code, /\bcreateBoundedCache\b/, `${file} must use createBoundedCache`);
  }
});
