import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const projectDir = resolve(import.meta.dirname, "../..");

function source(path) {
  return readFileSync(path, "utf8");
}

/**
 * Parse FEATURE_CATALOG entries from source. Architecture guards should stay
 * dependency-light and not import the Next/Prisma graph.
 */
function loadCatalogFromSource() {
  const text = source(resolve(projectDir, "src/lib/access/featureCatalog.ts"));
  const start = text.indexOf("export const FEATURE_CATALOG");
  const end = text.indexOf("] as const;", start);
  assert.ok(start >= 0 && end > start, "FEATURE_CATALOG block not found");
  const body = text.slice(start, end);

  const entries = [];
  const objectRe = /\{([^{}]|\{[^{}]*\})*\}/g;
  let match;
  while ((match = objectRe.exec(body))) {
    const block = match[0];
    if (!/\bid:\s*"/.test(block)) continue;
    const id = block.match(/\bid:\s*"([^"]+)"/)?.[1];
    if (!id) continue;
    const kind = block.match(/\bkind:\s*"(page|setting)"/)?.[1] ?? "page";
    const paths = [...(block.match(/\bpaths:\s*\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
      (m) => m[1],
    );
    const inDevelopment =
      /\bdefaults:\s*IN_DEVELOPMENT\b/.test(block) ||
      /\bdefaults:\s*\{\s*\.\.\.IN_DEVELOPMENT\b/.test(block);
    entries.push({ id, kind, paths, inDevelopment });
  }
  assert.ok(entries.length >= 10, `parsed too few catalog entries: ${entries.length}`);
  return entries;
}

function walkPages(directory) {
  if (!existsSync(directory)) return [];
  const out = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...walkPages(path));
    else if (entry.name === "page.tsx") out.push(path);
  }
  return out;
}

function resolveFeaturePages(featurePath) {
  const exact = resolve(projectDir, "src/app", featurePath.replace(/^\//, ""), "page.tsx");
  if (existsSync(exact)) return [exact];
  return walkPages(resolve(projectDir, "src/app", featurePath.replace(/^\//, "")));
}

function isRedirectOnly(text) {
  return /\bredirect\s*\(/.test(text) && !/\bFeatureGate\b|\bcheckFeatureAccess\b|\bcheckFeatureGateAvailability\b|\bfeatureAccessPolicy\b|\bloadFeatureAccessPolicy\b/.test(text);
}

function hasAccessGuard(text) {
  return (
    /\bFeatureGate\b/.test(text) ||
    /\bcheckFeatureAccess\b/.test(text) ||
    /\bcheckFeatureGateAvailability\b/.test(text) ||
    // Custom page-level gate that still reads the same policy row (e.g. ai-connections).
    /\bfeatureAccessPolicy\b/.test(text) ||
    /\bloadFeatureAccessPolicy\b/.test(text)
  );
}

test("FEATURE_CATALOG page features have FeatureGate/checkFeatureAccess (or equivalent) on page.tsx", () => {
  const catalog = loadCatalogFromSource();
  const violations = [];

  for (const feature of catalog) {
    if (feature.kind === "setting") continue;
    if (feature.paths.length === 0) {
      violations.push(`${feature.id}: page feature has empty paths`);
      continue;
    }

    let sawGuardedPage = false;
    for (const featurePath of feature.paths) {
      const pages = resolveFeaturePages(featurePath);
      if (pages.length === 0) {
        violations.push(`${feature.id}: no page.tsx under ${featurePath}`);
        continue;
      }
      for (const page of pages) {
        const text = source(page);
        if (isRedirectOnly(text)) continue;
        if (!hasAccessGuard(text)) {
          violations.push(`${feature.id}: ${page.replace(`${projectDir}/`, "")} missing FeatureGate/checkFeatureAccess`);
          continue;
        }
        sawGuardedPage = true;
      }
    }
    if (!sawGuardedPage) {
      violations.push(`${feature.id}: only redirect pages found; no gated content page`);
    }
  }

  assert.deepEqual(violations, [], `feature page gate violations:\n${violations.join("\n")}`);
});

test("client nav entries for IN_DEVELOPMENT catalog features go through useVisibleFeatures().can()", () => {
  const catalog = loadCatalogFromSource();
  const inDevPaths = new Map();
  for (const feature of catalog) {
    if (feature.kind === "setting" || !feature.inDevelopment) continue;
    for (const path of feature.paths) inDevPaths.set(path, feature.id);
  }

  const navFiles = [
    "src/components/SiteHeaderNav.tsx",
    "src/components/quant/QuantSidebarNav.tsx",
    "src/components/forecast/ForecastSidebarNav.tsx",
  ].map((rel) => resolve(projectDir, rel));

  const violations = [];
  for (const file of navFiles) {
    if (!existsSync(file)) continue;
    const text = source(file);
    const usesCan = /useVisibleFeatures/.test(text) && /\.can\s*\(/.test(text);
    for (const [path, featureId] of inDevPaths) {
      const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const hrefLiteral = new RegExp(`href:\\s*["']${escaped}["']`);
      if (!hrefLiteral.test(text)) continue;
      if (!usesCan) {
        violations.push(`${file.replace(`${projectDir}/`, "")}: IN_DEVELOPMENT ${featureId} (${path}) without can()`);
        continue;
      }
      if (!text.includes(`"${featureId}"`) && !text.includes(`'${featureId}'`)) {
        violations.push(
          `${file.replace(`${projectDir}/`, "")}: path ${path} present but featureId ${featureId} not referenced`,
        );
      }
    }
  }

  assert.deepEqual(violations, [], `nav hard-link violations:\n${violations.join("\n")}`);
});
