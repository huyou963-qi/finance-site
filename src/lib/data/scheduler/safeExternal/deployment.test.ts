import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { SEED_CATALOG_REGISTRY, VERIFY_CATALOG_REGISTRY } from "../seedCatalogRegistry";

function dryRunApply(extraArgs: string[]): string {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/data-worker/apply-all.ts", "--dry-run", ...extraArgs],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("fast deployments skip live SAFE workbook discovery while keeping offline links", () => {
  assert.equal(SEED_CATALOG_REGISTRY["safe-external"]?.script, "seed-safe-external");
  assert.equal(VERIFY_CATALOG_REGISTRY["safe-external"]?.script, "verify-safe-external");

  const fastDeployPlan = dryRunApply([
    "--skip-migrate",
    "--skip-equity",
    "--skip-calendar",
    "--skip-backfill",
    "--skip-verify",
  ]);
  assert.doesNotMatch(fastDeployPlan, /seed:safe-external/);
  assert.match(fastDeployPlan, /seed:zzz-audited-definitions/);
  assert.match(fastDeployPlan, /release-packages/);
  assert.match(fastDeployPlan, /rebuild-global-catalog-layout/);
});

test("full maintenance apply still runs seed:safe-external without --latest-only", () => {
  const fullPlan = dryRunApply(["--only=safe-external", "--skip-migrate", "--skip-equity"]);
  assert.match(fullPlan, /seed:safe-external\s+npm run data:seed -- --catalog=safe-external(?:\r?\n|$)/);
  assert.doesNotMatch(fullPlan, /--catalog=safe-external[^\r\n]*--latest-only/);
});
