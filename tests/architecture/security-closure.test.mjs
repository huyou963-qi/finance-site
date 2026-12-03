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
    "src/app/api/tools/bookmarks/route.ts",
    "src/app/api/tools/cot-report/route.ts",
    "src/app/api/tools/macro-chart-prefs/route.ts",
    "src/app/api/investments/route.ts",
    "src/app/api/investments/[id]/route.ts",
    "src/app/api/investments/[id]/actions/route.ts",
    "src/app/api/investments/[id]/catalysts/route.ts",
    "src/app/api/investments/[id]/research/route.ts",
    "src/app/api/investments/[id]/trade-plan/route.ts",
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

test("Dependabot is configured for weekly grouped npm and GitHub Actions updates", () => {
  const path = resolve(root, ".github/dependabot.yml");
  assert.equal(existsSync(path), true, ".github/dependabot.yml must exist");
  const yml = readFileSync(path, "utf8");
  assert.match(yml, /package-ecosystem:\s*"npm"/);
  assert.match(yml, /package-ecosystem:\s*"github-actions"/);
  assert.match(yml, /interval:\s*"weekly"/);
  assert.match(yml, /groups:/);
});
