/**
 * data:apply — 幂等「落库」编排：把 git 里的 catalog 代码在目标环境重建为数据库状态。
 *
 * 设计前提（见 docs/DATA_DEPLOY_SYNC.md）：开发库不是事实来源，而是缓存；
 * 事实来源是 git 的 seed catalog + FRED。任何环境跑本脚本即收敛到与代码一致的
 * DB 状态——指标/订阅/发布包/目录布局由幂等 upsert 重建，历史观测由已运行的
 * worker（nextRunAt 触发全量回填）自动灌满，无需拷贝任何数据。
 *
 * 用法：
 *   npm run data:apply                      # 全量：migrate + 所有 catalog seed + 包 + 布局 + 日历 + 各域自检
 *   npm run data:apply -- --dry-run         # 只打印执行计划
 *   npm run data:apply -- --only=monetary,cpi   # 仅这些域的 seed/verify（包/布局/日历/回填仍全局幂等执行）
 *   npm run data:apply -- --skip-layout   # 跳过美国目录布局重建
 *   npm run data:apply -- --skip-backfill   # 跳过回填（只落定义，观测交给 worker）
 *   npm run data:apply -- --skip-migrate --skip-verify   # 按需跳过
 *   npm run data:apply -- --skip-equity                  # 跳过美股 SP500 seed
 *
 * 全部步骤幂等，可在每次部署后无脑重复执行。
 */
import { spawnSync } from "node:child_process";
import {
  SEED_CATALOG_REGISTRY,
  VERIFY_CATALOG_REGISTRY,
  listSeedCatalogNames,
  listVerifyCatalogNames,
} from "../../src/lib/data/scheduler/seedCatalogRegistry";

type Flags = {
  dryRun: boolean;
  skipMigrate: boolean;
  skipLayout: boolean;
  skipCalendar: boolean;
  skipBackfill: boolean;
  skipVerify: boolean;
  skipEquity: boolean;
  continueOnError: boolean;
  only: string[] | null;
};

function parseFlags(): Flags {
  const argv = process.argv.slice(2);
  const onlyRaw = argv
    .find((a) => a.startsWith("--only="))
    ?.split("=")
    .slice(1)
    .join("=");
  return {
    dryRun: argv.includes("--dry-run"),
    skipMigrate: argv.includes("--skip-migrate"),
    skipLayout: argv.includes("--skip-layout"),
    skipCalendar: argv.includes("--skip-calendar"),
    skipBackfill: argv.includes("--skip-backfill"),
    skipVerify: argv.includes("--skip-verify"),
    skipEquity: argv.includes("--skip-equity"),
    continueOnError: argv.includes("--continue-on-error"),
    only: onlyRaw
      ? onlyRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : null,
  };
}

type Step = {
  label: string;
  /** npm script 名 */
  script: string;
  /** 传给 npm script 的参数（会经 `npm run <script> -- <args>`） */
  args: string[];
  /** true=失败即中止序列；false=记录失败但继续（自检类） */
  gating: boolean;
};

function buildPlan(flags: Flags): Step[] {
  const steps: Step[] = [];

  // 1) schema 迁移（prisma migrate deploy，前向非交互）
  if (!flags.skipMigrate) {
    steps.push({
      label: "migrate",
      script: "db:migrate",
      args: [],
      gating: true,
    });
  }

  // 1b) 美股行业：先 seed S&P 500 成分（带 GICS），再 seed 全美股宇宙（NYSE/Nasdaq/CBOE，
  //     createMany skipDuplicates 只补未分类新行，不覆盖标普 503 行的 GICS）。均幂等、离线读 git 快照。
  if (!flags.skipEquity) {
    steps.push({
      label: "equity:seed-sp500",
      script: "equity:seed-sp500",
      args: [],
      gating: false,
    });
    steps.push({
      label: "equity:seed-us-universe",
      script: "equity:seed-us-universe",
      args: [],
      gating: false,
    });
  }

  // 2) 各 catalog 指标/订阅 seed —— release-packages 必须最后（要链接已存在指标）
  // 这些目录依赖外部官方归档或工作簿动态发现序列定义；快速部署（--skip-backfill）
  // 明确不做外部采集，避免官网临时缺表或代理超时阻断应用发布。已有定义由后续
  // release-package/layout seed 幂等链接；首次接入或补历史走显式维护命令。
  const deploymentExternalDiscoverySeeds = new Set([
    "mofcom-trade",
    "nbs-fai",
    "nbs-industrial",
    "nbs-ppi",
    "nbs-realestate",
    "safe-external",
  ]);
  const latestOnlyExternalSeeds = new Set([
    "mofcom-trade",
    "nbs-realestate",
  ]);
  const seedNames = listSeedCatalogNames().filter(
    (name) =>
      name !== "release-packages" &&
      !(flags.skipBackfill && deploymentExternalDiscoverySeeds.has(name)),
  );
  const seedSelected = flags.only
    ? seedNames.filter((n) => flags.only!.includes(n))
    : seedNames;
  for (const name of seedSelected) {
    // 商务部外贸分类历史需串行请求数百个低频接口，通常约 7 分钟。部署阶段
    // 仅落最新一期和定义；完整历史由服务器后台的一次性 seed 任务完成，避免
    // GitHub Actions 到服务器的 SSH 会话因长期无输出而断开。
    // These providers have intentionally rate-limited archive backfills. Full
    // history is run as a detached one-off job, never in a deployment session.
    const isLongHistoricalSeed = latestOnlyExternalSeeds.has(name);
    // COT's 60-week backfill is one-off initialization work. The regular seed
    // only maintains catalog definitions and subscriptions; run --bulk-only
    // explicitly when historical COT observations need to be loaded.
    const isCot = name === "cot";
    const seedArgs = [
      `--catalog=${name}`,
      ...(isLongHistoricalSeed ? ["--latest-only"] : []),
      ...(isCot ? ["--skip-bulk"] : []),
      ...(flags.skipBackfill && ["mof-budget-accounts", "fiscal"].includes(name) ? ["--definitions-only"] : []),
    ];
    steps.push({
      label: `seed:${name}`,
      script: "data:seed",
      args: seedArgs,
      gating: true,
    });
  }

  // 3) 发布包（在全部指标 seed 之后）
  if (SEED_CATALOG_REGISTRY["release-packages"]) {
    steps.push({
      label: "release-packages",
      script: "data:seed-release-packages",
      args: [],
      gating: true,
    });
  }

  // Explicit maintenance path: read official history before removing precisely
  // identified monthly/cumulative contamination. Fast deployments do neither.
  if (!flags.skipBackfill && (!flags.only || flags.only.includes("mof-fiscal"))) {
    steps.push({ label: "mof-fiscal-history", script: "data:sync-mof-fiscal", args: [], gating: true });
    steps.push({ label: "mof-fiscal-period-repair", script: "data:repair-mof-fiscal-periods", args: ["--apply"], gating: true });
  }

  // 4) 所有国家重建为统一的九大宏观主题 + 可扫描子层级。目录定义来自代码，
  // 因而本机与生产库不会因各自的持久化布局而漂移。
  if (!flags.skipLayout) {
    steps.push({
      label: "rebuild-global-catalog-layout",
      script: "data:rebuild-global-catalog-layout",
      args: [],
      gating: true,
    });
  }

  // 5) 经济日历对齐（日历型发布包 → nextRunAt）
  if (!flags.skipCalendar) {
    steps.push({
      label: "sync-calendar",
      script: "data:sync-calendar",
      args: [],
      gating: false,
    });
  }

  // 6) 精准回填：为「有订阅但零观测」的新指标强制拉历史（sync-all-stale 碰不到它们，
  //    因新序列 nextRunAt 在未来、状态为 on_schedule 非 stale）。幂等、稳态零开销。
  if (!flags.skipBackfill) {
    // 上限 150：覆盖单维度增量绰绰有余，又避免 prod 若有大量慢速空序列时拖住部署；
    // 未处理的剩余项由 worker 与后续部署补齐（幂等）。
    steps.push({
      label: "backfill-empty",
      script: "data:backfill-empty",
      args: ["--limit=150"],
      gating: false,
    });
  }

  // 7) 各域自检（门禁）——全局 verify-catalog 单独运行。
  if (!flags.skipVerify) {
    const verifyNames = listVerifyCatalogNames().filter((n) => n !== "catalog");
    const verifySelected = flags.only
      ? verifyNames.filter((n) => flags.only!.includes(n))
      : verifyNames;
    for (const name of verifySelected) {
      steps.push({
        label: `verify:${name}`,
        script: "data:verify",
        args: [`--catalog=${name}`],
        gating: false, // 收集所有失败，末尾统一以非零退出
      });
    }
  }

  return steps;
}

function runStep(step: Step): { ok: boolean; ms: number } {
  const started = Date.now();
  const npmArgs = [
    "run",
    step.script,
    ...(step.args.length ? ["--", ...step.args] : []),
  ];
  const result = spawnSync("npm", npmArgs, {
    stdio: "inherit",
    shell: true,
    env: process.env,
  });
  return { ok: (result.status ?? 1) === 0, ms: Date.now() - started };
}

function main() {
  const flags = parseFlags();
  const plan = buildPlan(flags);

  console.log(
    `\n[data:apply] 执行计划（${plan.length} 步）${flags.only ? ` · only=${flags.only.join(",")}` : ""}`,
  );
  for (const s of plan) {
    console.log(
      `  ${s.gating ? "•" : "◦"} ${s.label.padEnd(22)} npm run ${s.script}${s.args.length ? " -- " + s.args.join(" ") : ""}`,
    );
  }
  console.log("  （• 门禁步骤失败即中止；◦ 记录失败但继续）\n");

  if (flags.dryRun) {
    console.log("[data:apply] --dry-run：未执行任何步骤");
    return;
  }

  const results: { label: string; ok: boolean; ms: number }[] = [];
  let aborted = false;

  for (const step of plan) {
    console.log(`\n===== ▶ ${step.label} =====`);
    const r = runStep(step);
    results.push({ label: step.label, ...r });
    if (!r.ok) {
      console.error(
        `[data:apply] ✗ ${step.label} 失败（${(r.ms / 1000).toFixed(1)}s）`,
      );
      if (step.gating && !flags.continueOnError) {
        aborted = true;
        break;
      }
    } else {
      console.log(
        `[data:apply] ✓ ${step.label}（${(r.ms / 1000).toFixed(1)}s）`,
      );
    }
  }

  console.log("\n========== 汇总 ==========");
  for (const r of results) {
    console.log(
      `  ${r.ok ? "✓" : "✗"} ${r.label.padEnd(22)} ${(r.ms / 1000).toFixed(1)}s`,
    );
  }
  const failed = results.filter((r) => !r.ok);
  if (aborted) {
    console.error(
      `\n[data:apply] 中止：门禁步骤失败。已完成 ${results.length}/${plan.length} 步。`,
    );
    process.exit(1);
  }
  if (failed.length > 0) {
    console.error(
      `\n[data:apply] 完成但有 ${failed.length} 项自检失败：${failed.map((f) => f.label).join(", ")}`,
    );
    process.exit(1);
  }
  console.log(
    `\n[data:apply] 全部 ${results.length} 步通过${flags.skipBackfill ? "（已跳过回填，观测由 worker 按 nextRunAt 自动补齐）" : "，新指标观测已回填"}。`,
  );
}

main();
