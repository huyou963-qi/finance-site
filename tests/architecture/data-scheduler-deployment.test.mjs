import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("production deploy waits for successful CI and checks out the tested commit", () => {
  const ci = read(".github/workflows/ci.yml");
  const deploy = read(".github/workflows/deploy.yml");
  assert.match(ci, /^  workflow_call:/m);
  for (const job of ["l3", "billing-integration"]) {
    const definition = ci.split(/^  (?=[\w-]+:)/m).find((section) => section.startsWith(`${job}:`));
    assert.ok(definition, `${job} must be part of CI`);
    assert.doesNotMatch(definition, /^    (if|continue-on-error):/m);
  }
  assert.match(deploy, /^  workflow_run:\s+workflows: \[CI\]\s+types: \[completed\]\s+branches: \[main\]/m);
  assert.doesNotMatch(deploy, /^  push:/m);
  assert.match(deploy, /^  manual-ci:\s+if: github\.event_name == 'workflow_dispatch'\s+uses: \.\/\.github\/workflows\/ci\.yml/m);
  assert.match(deploy, /^  build-and-deploy:\s+needs: manual-ci/m);
  assert.match(deploy, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(deploy, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(deploy, /github\.event_name == 'workflow_dispatch' && needs\.manual-ci\.result == 'success'/);
  assert.match(deploy, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}/);
});

test("daily macro audit checks FRED and Chinese trade sources before and after repair", () => {
  const workflow = read(".github/workflows/audit-macro-freshness.yml");
  const auditCommands = [...workflow.matchAll(/npm run data:audit-freshness -- ([^'\r\n]+)/g)].map((match) => match[1].split(" "));
  assert.equal(auditCommands.length, 2);
  for (const args of auditCommands) {
    assert.ok(args.includes("--live-fred"));
    assert.ok(args.includes("--live-china"));
  }
  assert.ok(auditCommands[1].includes("--strict"));
});

test("production deployment installs the recurring macro data scheduler", () => {
  const deploy = read(".github/workflows/deploy.yml");
  const release = read("scripts/ops/deploy-release.sh");
  const cron = read("scripts/ops/finance-site-data-scheduler.cron");

  assert.match(deploy, /deploy-release\.sh/);
  assert.match(
    release,
    /install -m 0644 scripts\/ops\/finance-site-data-scheduler\.cron \/etc\/cron\.d\/finance-site-data-scheduler/,
  );
  assert.match(cron, /\*\/5 \* \* \* \* root .*npm run data:worker/);
  assert.match(cron, /2 \* \* \* \* root .*npm run data:sync-calendar/);
  assert.match(cron, /\/tmp\/finance-data-worker\.lock/);
  assert.match(cron, /\/tmp\/finance-sync-calendar\.lock/);
  assert.match(cron, /FINANCE_SITE_DATA_PATH=\/opt\/finance-site-jp-data/);
});

test("scheduler uses independent releases and deployment waits before replacing shared files", () => {
  const sync = read("scripts/ops/sync-cron-checkout.sh");
  const deploy = read(".github/workflows/deploy.yml");
  const release = read("scripts/ops/deploy-release.sh");
  assert.match(sync, /rsync -a "\$SRC_PATH\/node_modules\/" "\$RELEASE_PATH\/node_modules\/"/);
  assert.match(sync, /mv -Tf .*"\$JP_PATH"/);
  assert.match(sync, /mv "\$JP_PATH" "\$LEGACY_PATH"/);
  assert.match(sync, /RELEASE_ROOT\/runtime-data/);
  assert.doesNotMatch(sync, /不带锁重试|ln -s "\$SRC_PATH\/node_modules"/);
  assert.match(deploy, /cancel-in-progress: false/);
  assert.match(release, /sh scripts\/ops\/sync-cron-checkout\.sh/);
  assert.ok(
    release.indexOf("flock -w 1800 8")
      < release.indexOf('sh scripts/ops/sync-cron-checkout.sh "$RELEASE_PATH"'),
  );
});

test("zero-downtime deploy uses alternate port, health gate, and nginx upstream cutover", () => {
  const release = read("scripts/ops/deploy-release.sh");
  const health = read("src/app/api/health/route.ts");
  assert.match(release, /NEW_PORT=3001/);
  assert.match(release, /finance_site_app/);
  assert.match(release, /\/api\/health/);
  assert.match(release, /deploy_smoke/);
  assert.match(release, /rollback_to_previous/);
  assert.match(health, /prisma\.\$queryRaw/);
  assert.match(health, /ok:\s*true/);
});

test("deploy prunes old worker releases after sync; prune keeps active and runtime-data", () => {
  // Zero-downtime path: prune runs inside deploy-release.sh after sync-cron-checkout,
  // not inline in deploy.yml (which only invokes deploy-release.sh).
  const release = read("scripts/ops/deploy-release.sh");
  const prune = read("scripts/ops/prune-worker-releases.sh");
  assert.match(release, /prune-worker-releases\.sh --apply --keep 5/);
  assert.match(release, /export PRUNE_WORKER_RELEASES_LOCKED=1/);
  assert.ok(
    release.indexOf("PRUNE_WORKER_RELEASES_LOCKED=1")
      < release.indexOf("prune-worker-releases.sh --apply"),
    "must skip nested flock while deploy already holds worker/calendar locks",
  );
  assert.ok(
    release.indexOf("sync-cron-checkout.sh") < release.indexOf("prune-worker-releases.sh"),
    "prune must run after the new release is activated",
  );
  assert.match(prune, /APPLY=0/);
  assert.match(prune, /--apply\) APPLY=1/);
  assert.match(prune, /runtime-data/);
  assert.match(prune, /拒绝删除 active/);
  assert.match(prune, /拒绝删除 runtime-data/);
  assert.ok(
    prune.indexOf("find \"$RELEASE_ROOT\" -mindepth 1 -maxdepth 1 -type d -name 'release-*' -printf '%T@")
      < prune.lastIndexOf("migrate_runtime_data"),
    "mtime snapshot must precede migrate/retarget so ln -sfn cannot scramble keep order",
  );
});

test("macro selected lists show the actual latest observation on desktop and mobile", () => {
  const route = read("src/app/api/data/instruments/route.ts");
  const macro = read("src/app/macro/MacroSection.tsx");
  const desktop = read("src/components/SelectedIndicatorsList.tsx");
  const mobile = read("src/components/macro/mobile/MacroMobileSelectedPanel.tsx");

  assert.match(route, /macroPoints:\s*\{/);
  assert.match(route, /latestObsDate: macroPoints\[0\]\?\.obsDate/);
  assert.match(macro, /typeof item\.latestObsDate === "string"/);
  // 文案经 tr() 按界面语言显示（中文站原样）
  assert.match(desktop, /\[tr\("最新观测"\), row\.updatedAt\]/);
  assert.match(mobile, /tr\("观测 \{updatedAt\}", \{ updatedAt: row\.updatedAt \}\)/);
});

test("fast deploy data:apply skips external-discovery seeds that hit live China official proxy", () => {
  const applyAll = read("scripts/data-worker/apply-all.ts");
  for (const name of [
    "mofcom-trade",
    "nbs-fai",
    "nbs-industrial",
    "nbs-ppi",
    "nbs-realestate",
    "safe-external",
  ]) {
    assert.match(
      applyAll,
      new RegExp(`["']${name}["']`),
      `apply-all.ts deploymentExternalDiscoverySeeds must include ${name}`,
    );
  }
});
