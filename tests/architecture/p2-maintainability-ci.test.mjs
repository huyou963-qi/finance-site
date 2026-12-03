import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

test("releasePackageCatalog stays a thin regional aggregator over releasePackages/*", () => {
  const catalog = read("src/lib/data/scheduler/releasePackageCatalog.ts");
  const lineCount = catalog.split(/\r?\n/).length;
  assert.ok(
    lineCount <= 150,
    `releasePackageCatalog.ts should remain a thin aggregator (<=150 lines, got ${lineCount}); add packages under releasePackages/{eu,jp,cn,us,intl}.ts`,
  );
  for (const region of ["eu", "jp", "cn", "us", "intl"]) {
    assert.match(catalog, new RegExp(`releasePackages/${region}`));
  }
});

test("macroChartOption stays a thin barrel over src/lib/macroChart/*", () => {
  const barrel = read("src/lib/macroChartOption.ts");
  const lineCount = barrel.split(/\r?\n/).length;
  assert.ok(
    lineCount <= 60,
    `macroChartOption.ts should remain a thin barrel (<=60 lines, got ${lineCount}); edit src/lib/macroChart/* modules instead`,
  );
  for (const sub of ["shared", "seasonalAndPie", "analyticalCharts", "timeSeries"]) {
    assert.match(barrel, new RegExp(`\\./macroChart/${sub}`));
  }
});

test("CI avoids duplicate push+PR triggers on feature branches while enforcing lint and build caches", () => {
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /on:\r?\n\s+push:\r?\n\s+branches:\s*\[main\]/);
  assert.match(ci, /pull_request:\r?\n\s+branches:\s*\[main\]/);
  assert.match(ci, /npm run lint/);
  assert.match(ci, /npm run typecheck:scripts/);
  assert.match(ci, /actions\/cache@v\d+/);

  const nextConfig = read("next.config.ts");
  assert.match(nextConfig, /ignoreDuringBuilds:\s*true/);
});
