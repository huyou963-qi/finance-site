import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

function walk(dir, predicate) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full, predicate));
    } else if (predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test("all Web-path server fetch() callers in src/lib include a timeout or AbortSignal", () => {
  const libDir = resolve(root, "src/lib");
  const files = walk(libDir, (full, name) => /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name));
  const browserOnlyAllowed = new Set([
    "src/lib/errorReports/clientReport.ts",
    "src/lib/data/providers/klineProviderTypes.ts",
  ]);
  const missing = [];

  for (const full of files) {
    const rel = relative(root, full).split(sep).join("/");
    if (rel.startsWith("src/lib/data/scheduler/") || browserOnlyAllowed.has(rel)) continue;
    const src = readFileSync(full, "utf8");
    if (/^\s*['"]use client['"]/m.test(src)) continue;

    const lines = src.split(/\r?\n/);
    const hasGlobalFetchCall = lines.some(
      (line) =>
        /(?<![.\w])fetch\s*\(/.test(line) &&
        !/\b(?:async|function)\s+fetch\s*\(/.test(line) &&
        !/^\s*(?:\/\/|\*)/.test(line),
    );
    if (!hasGlobalFetchCall) continue;

    const hasTimeoutOrSignal =
      /AbortSignal\.timeout\(|new AbortController\(|\bsignal\s*[:,}]/.test(src);
    if (!hasTimeoutOrSignal) {
      missing.push(rel);
    }
  }

  assert.deepEqual(
    missing,
    [],
    `Server-side fetch() callers without AbortSignal.timeout/signal: ${missing.join(", ")}`,
  );
});

test("hardened user API routes mask internal errors with safeClientErrorMessage", () => {
  const hardenedRoutes = [
    "src/app/api/data/macro-regime-bands/route.ts",
    "src/app/api/data/instruments/route.ts",
    "src/app/api/equity/regime-live-ledger/route.ts",
    "src/app/api/equity/backtest/route.ts",
    "src/app/api/equity/backtest/[runId]/route.ts",
    "src/app/api/equity/robustness/route.ts",
    "src/app/api/equity/robustness/[runId]/route.ts",
    "src/app/api/equity/screener/strategies/route.ts",
    "src/app/api/error-reports/route.ts",
    "src/app/api/events/chart-markers/route.ts",
    "src/app/api/events/for-chart/route.ts",
    "src/app/api/events/symbol-profile/route.ts",
    "src/app/api/tools/asset-return-templates/route.ts",
    "src/app/api/tools/asset-returns/route.ts",
    "src/app/api/tools/cot-report/route.ts",
    "src/app/api/tools/macro-chart-prefs/route.ts",
    "src/app/api/investments/route.ts",
    "src/app/api/investments/[id]/route.ts",
    "src/app/api/investments/[id]/actions/route.ts",
    "src/app/api/investments/[id]/catalysts/route.ts",
    "src/app/api/investments/[id]/research/route.ts",
    "src/app/api/investments/[id]/trade-plan/route.ts",
    "src/app/api/data/macro/route.ts",
    "src/app/api/data/klines/route.ts",
    "src/app/api/data/macro-observations/route.ts",
    "src/app/api/data/fmp-catalog/route.ts",
    "src/app/api/data/chart-fundamentals/route.ts",
    "src/app/api/data/ttm-pe/route.ts",
    "src/app/api/data/indicator-search/route.ts",
    "src/app/api/equity/fundamentals-overview/route.ts",
    "src/app/api/investments/[id]/export/route.ts",
    "src/app/api/investments/[id]/reviews/route.ts",
  ];

  for (const routePath of hardenedRoutes) {
    const src = read(routePath);
    assert.match(
      src,
      /safeClientErrorMessage\(/,
      `${routePath} must use safeClientErrorMessage() instead of leaking raw error.message`,
    );
  }
});

test("Phase 1 guards: investments APIs gated, fundamentalsAgg selects columns, usNfp caches payload, 13F consensus adjusts splits", () => {
  const investmentRoutes = walk(
    resolve(root, "src/app/api/investments"),
    (_full, name) => name === "route.ts",
  );
  assert.ok(investmentRoutes.length >= 8);
  for (const full of investmentRoutes) {
    const src = readFileSync(full, "utf8");
    assert.match(src, /guardFeatureApi\s*\(\s*req,\s*"investments"/, `${full} must enforce investments feature gate`);
  }

  const stockDataQuery = read("src/app/api/equity/stock-data/query/route.ts");
  assert.match(stockDataQuery, /guardInstitutionsApi\s*\(/, "stock-data/query must gate inst.* indicators");

  const fundAgg = read("src/lib/equity/fundamentalsAgg.ts");
  assert.match(fundAgg, /createBoundedCache/, "fundamentalsAgg must cache overview aggregation");
  assert.doesNotMatch(
    fundAgg,
    /equityFundamentalSnapshot\.findMany\(\{(?:(?!select:)[\s\S])*?\}\)/,
    "fundamentalsAgg must never query equityFundamentalSnapshot without explicit select",
  );

  const usNfp = read("src/lib/forecast/usNfp/service.ts");
  assert.match(usNfp, /payloadCache\s*=\s*createBoundedCache/, "usNfp/service.ts must define payloadCache");
  assert.match(usNfp, /payloadCache\.getOrCompute\(/, "getUsNfpNowcast must serve through payloadCache");

  const instQuery = read("src/lib/equity/institutional/query.ts");
  assert.match(instQuery, /FROM mds\.equity_split[\s\S]*split_factor/, "13F consensus must apply equity_split adjustment");
});

test("Phase 2 guards: root layout loads only common English text, client components avoid heavy event image catalogs and full echarts-for-react", () => {
  const rootLayout = read("src/app/layout.tsx");
  assert.match(rootLayout, /getSegmentTextDict\(\["common"\]\)/, "RootLayout must inject only the common English dictionary");
  assert.match(rootLayout, /<ViewerAccessProvider\b/, "RootLayout must provide ViewerAccessProvider");

  for (const rel of [
    "src/app/equity/ownership/OwnershipClient.tsx",
    "src/components/articles/ArticleChart.tsx",
  ]) {
    const src = read(rel);
    assert.doesNotMatch(src, /import\(\s*['"]echarts-for-react['"]\s*\)/, `${rel} must not import full echarts-for-react`);
    assert.match(src, /LazyMacroECharts|echarts-for-react\/lib\/core/, `${rel} must use lazy tree-shaken echarts core`);
  }

  for (const rel of [
    "src/components/events/horizontal-timeline/EventTimelineCard.tsx",
    "src/components/events/mobile/MobileEventTimeline.tsx",
  ]) {
    const src = read(rel);
    assert.doesNotMatch(
      src,
      /eventTimelineMedia|eventTopicImageCatalog|eventTimelineImageCatalog/,
      `${rel} must not pull 83KB static event image catalogs into client bundle`,
    );
  }
});

test("Phase 4 guards: production src/ never uses $queryRawUnsafe or $executeRawUnsafe", () => {
  const srcFiles = walk(
    resolve(root, "src"),
    (_full, name) => /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name),
  );
  const offenders = [];
  for (const full of srcFiles) {
    const code = readFileSync(full, "utf8");
    if (/\$(?:query|execute)RawUnsafe\s*\(/.test(code)) {
      offenders.push(relative(root, full).split(sep).join("/"));
    }
  }
  assert.deepEqual(offenders, [], `Unsafe raw Prisma SQL found in src/: ${offenders.join(", ")}`);

  const prismaSrc = read("src/lib/prisma.ts");
  assert.match(
    prismaSrc,
    /typeof window === ["']undefined["']/,
    "src/lib/prisma.ts must guard server runtime before instantiating PrismaClient or attaching $on",
  );
});

test("Dependabot is configured for weekly grouped npm and GitHub Actions updates", () => {
  const path = resolve(root, ".github/dependabot.yml");
  assert.equal(existsSync(path), true, ".github/dependabot.yml must exist");
  const yml = readFileSync(path, "utf8");
  assert.match(yml, /package-ecosystem:\s*"npm"/);
  assert.match(yml, /package-ecosystem:\s*"github-actions"/);
  assert.match(yml, /interval:\s*"weekly"/);
  assert.match(yml, /groups:/);
});
