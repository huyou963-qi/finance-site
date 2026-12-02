import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "../..");

function walk(directory, predicate = () => true) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(path, predicate));
    else if (predicate(path)) files.push(path);
  }
  return files;
}

function source(path) {
  return readFileSync(path, "utf8");
}

const codeFile = (path) => [".ts", ".tsx"].includes(extname(path));

test("client bundles do not read server-only environment variables", () => {
  const violations = [];
  for (const file of walk(resolve(root, "src"), codeFile)) {
    const text = source(file);
    if (!/^\s*["']use client["'];?/m.test(text)) continue;
    const variables = [...text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)]
      .map((match) => match[1])
      .filter((name) => !name.startsWith("NEXT_PUBLIC_"));
    if (variables.length) violations.push(`${file}: ${variables.join(", ")}`);
  }
  assert.deepEqual(violations, [], `server secrets referenced by client code:\n${violations.join("\n")}`);
});

test("every admin API route enforces an admin or scoped permission guard", () => {
  const apiRoot = resolve(root, "src", "app", "api", "admin");
  const violations = walk(apiRoot, (path) => path.endsWith("route.ts"))
    .filter((file) => !/\brequireAdmin(?:Permission)?\s*\(/.test(source(file)));
  assert.deepEqual(violations, [], `admin routes without an admin permission guard:\n${violations.join("\n")}`);
});

test("admin API routes use canonical requireAdmin from @/lib/auth/requireAdmin", () => {
  const apiRoot = resolve(root, "src", "app", "api", "admin");
  const violations = walk(apiRoot, (path) => path.endsWith("route.ts")).filter((file) => {
    const text = source(file);
    return /\brequireAdmin\b/.test(text) && /from\s+["']@\/lib\/api\/eventAuth["']/.test(text);
  });
  assert.deepEqual(
    violations,
    [],
    `admin routes still import requireAdmin from eventAuth:\n${violations.join("\n")}`,
  );
});

test("open SSRF proxy-example route is removed", () => {
  assert.equal(
    walk(resolve(root, "src", "app", "api"), (path) => path.endsWith("route.ts")).some((file) =>
      file.includes(`${"proxy-example"}`),
    ),
    false,
  );
});

test("middleware attaches x-request-id and health route pings the database", () => {
  const middleware = source(resolve(root, "src", "middleware.ts"));
  const health = source(resolve(root, "src", "app", "api", "health", "route.ts"));
  assert.match(middleware, /x-request-id|REQUEST_ID_HEADER/);
  assert.match(health, /prisma\.\$queryRaw/);
  assert.match(health, /ok:\s*true/);
});

test("pages directly rendering useSearchParams clients provide Suspense", () => {
  const violations = [];
  const pages = walk(resolve(root, "src", "app"), (path) => path.endsWith("page.tsx"));
  for (const page of pages) {
    const pageText = source(page);
    const localImports = [...pageText.matchAll(/from\s+["'](\.\.?\/[^"']+)["']/g)];
    const importsSearchParamsClient = localImports.some((match) => {
      const base = resolve(dirname(page), match[1]);
      const candidates = [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts"), resolve(base, "index.tsx")];
      return candidates.some((candidate) => {
        try {
          return /\buseSearchParams\s*\(/.test(source(candidate));
        } catch {
          return false;
        }
      });
    });
    if (importsSearchParamsClient && !/<Suspense\b/.test(pageText)) violations.push(page);
  }
  assert.deepEqual(violations, [], `pages missing Suspense around useSearchParams clients:\n${violations.join("\n")}`);
});

test("production source contains no committed private-key blocks", () => {
  const productionRoots = ["src", "scripts", "prisma"].map((directory) => resolve(root, directory));
  const violations = productionRoots
    .flatMap((directory) => walk(directory, codeFile))
    .filter((file) => /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(source(file)));
  assert.deepEqual(violations, [], `private keys found in source files:\n${violations.join("\n")}`);
});

test("tests do not depend on ignored machine-local runtime files", () => {
  const testFiles = walk(resolve(root, "src"), (path) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path));
  const forbiddenPath = /["'](?:\.data|\.env(?:\.local)?)(?:[\\/][^"']*)?["']/;
  const violations = testFiles.filter((file) => forbiddenPath.test(source(file)));
  assert.deepEqual(
    violations,
    [],
    `tests reference ignored local files; use inline data or committed fixtures:\n${violations.join("\n")}`,
  );
});

test("requireAdmin enforces same-origin protection on state-changing requests", () => {
  const guardSource = source(resolve(root, "src", "lib", "auth", "requireAdmin.ts"));
  assert.match(guardSource, /\brequireSameOrigin\s*\(/);
  assert.match(guardSource, /\bisStateChangingMethod\s*\(/);
  assert.match(guardSource, /\bAdminAuthError\b/);
  assert.doesNotMatch(guardSource, /includes\(\s*["']未登录["']\s*\)|includes\(\s*["']权限["']\s*\)/);
});

test("admin API routes use adminErrorResponse instead of brittle substring auth checks", () => {
  const apiRoot = resolve(root, "src", "app", "api", "admin");
  const violations = walk(apiRoot, (path) => path.endsWith("route.ts")).filter((file) => {
    const text = source(file);
    return /includes\(\s*["']未登录["']\s*\)|includes\(\s*["']权限["']\s*\)/.test(text);
  });
  assert.deepEqual(
    violations,
    [],
    `admin routes still classify auth errors by Chinese substring matching:\n${violations.join("\n")}`,
  );
});

test("scripts directory is covered by TypeScript typecheck in verify:quick", () => {
  const scriptsTsconfig = JSON.parse(source(resolve(root, "tsconfig.scripts.json")));
  assert.ok(
    Array.isArray(scriptsTsconfig.include) &&
      scriptsTsconfig.include.some((pattern) => String(pattern).startsWith("scripts/")),
    "tsconfig.scripts.json must include scripts/**",
  );
  const pkg = JSON.parse(source(resolve(root, "package.json")));
  assert.match(String(pkg.scripts?.["typecheck:scripts"] ?? ""), /tsc\s+--noEmit\s+-p\s+tsconfig\.scripts\.json/);
  assert.match(String(pkg.scripts?.["verify:quick"] ?? ""), /\btypecheck:scripts\b/);
});

test("high-risk in-process server caches use canonical createBoundedCache", () => {
  const managedCacheFiles = [
    "src/lib/forecast/usCpi/service.ts",
    "src/lib/forecast/usNfp/service.ts",
    "src/lib/forecast/usGdp/service.ts",
    "src/lib/market/data.ts",
    "src/lib/equity/industryFinancialsStore.ts",
    "src/lib/equity/sectorStageTransmission.ts",
    "src/lib/equity/sectorRegimeForwardStudy.ts",
    "src/app/api/equity/sector-performance/route.ts",
    "src/lib/data/indicatorSearch.ts",
    "src/lib/data/marketQuoteProvider.ts",
    "src/lib/data/eastmoneySearch.ts",
    "src/lib/errorReports/rateLimit.ts",
  ];
  const violations = managedCacheFiles.filter(
    (rel) => !/\bcreateBoundedCache\s*[<(]/.test(source(resolve(root, rel))),
  );
  assert.deepEqual(
    violations,
    [],
    `managed server caches must use createBoundedCache:\n${violations.join("\n")}`,
  );
});

test("scheduler dispatch delegates to registry and MacroSection uses single-source template/label registries", () => {
  const dispatcher = source(
    resolve(root, "src", "lib", "data", "scheduler", "fetchSubscriptionIncremental.ts"),
  );
  assert.match(dispatcher, /\bresolveRestFetchIncremental\s*\(/);
  assert.match(dispatcher, /\bresolveBulkFetchIncremental\s*\(/);

  const macroSection = source(resolve(root, "src", "app", "macro", "MacroSection.tsx"));
  assert.match(macroSection, /\bHARDCODED_BUILTIN_TEMPLATE_LIST\b/);
  assert.match(macroSection, /\bMACRO_VIRTUAL_KEY_LABELS\b/);
});

test("retired IBKR config remnants stay removed and mysql2 stays out of runtime dependencies", () => {
  const nextConfig = source(resolve(root, "next.config.ts"));
  assert.doesNotMatch(nextConfig, /@stoqey\/ib/);

  const eslintConfig = source(resolve(root, "eslint.config.mjs"));
  assert.doesNotMatch(eslintConfig, /clientportal\.gw/);

  const pkg = JSON.parse(source(resolve(root, "package.json")));
  assert.equal(
    Object.prototype.hasOwnProperty.call(pkg.dependencies ?? {}, "mysql2"),
    false,
    "mysql2 is only used by historical migration scripts and must stay in devDependencies",
  );
});

test("middleware applies baseline security headers and centralized Cookie CSRF protection", () => {
  const mw = source(resolve(root, "src", "middleware.ts"));
  assert.match(mw, /\bapplyBaselineSecurityHeaders\s*\(/);
  assert.match(mw, /\bshouldEnforceCookieCsrf\s*\(/);
  assert.match(mw, /\brequireSameOrigin\s*\(/);
});

test("scheduler and alert modules never invoke fetch() without an explicit timeout or AbortSignal", () => {
  const schedulerFiles = walk(resolve(root, "src", "lib", "data", "scheduler")).filter(
    (file) => !file.includes(".test.") && !file.includes(".spec."),
  );
  const offenders = [];
  for (const file of schedulerFiles) {
    const code = source(file);
    if (/\bfetch\s*\(/.test(code) && !/AbortSignal|AbortController|timeout/i.test(code)) {
      offenders.push(rel(file));
    }
  }
  assert.deepEqual(offenders, [], `Scheduler fetch without timeout: ${offenders.join(", ")}`);
});

test("public email-sending auth endpoints enforce same-origin and IP rate limiting", () => {
  for (const route of [
    "src/app/api/auth/register/route.ts",
    "src/app/api/auth/recovery/request/route.ts",
  ]) {
    const code = source(resolve(root, route));
    assert.match(code, /\brequireSameOrigin\s*\(/, `${route} must call requireSameOrigin`);
    assert.match(code, /\ballowRateLimit\s*\(/, `${route} must call allowRateLimit`);
  }
});
