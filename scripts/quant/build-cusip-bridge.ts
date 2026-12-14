/**
 * CUSIP↔symbol 桥构建（Phase 5 WS1 升级版：全美股宇宙 + 精选 ETF + mds.sec_cusip_security 主字典）。
 *
 * 从一个或多个 13F 数据集 INFOTABLE 抽取 distinct（CUSIP, NAMEOFISSUER, TITLEOFCLASS, filer 数），
 * 与全美股宇宙（mds.equity_security 全表，标普 500 优先）∪ 精选 ETF（etfCatalog.ts）匹配：
 * 1. 所有有效 CUSIP 落入 `mds.sec_cusip_security`（保存原名、类别、匹配置信度、支持多历史 CUSIP→同一 symbol 与 ETF）；
 * 2. 命中的个股规范主 CUSIP 同步回填 `mds.equity_security.cusip`（保持既有逻辑 100% 兼容，绝不把 ETF 写入 equity_security）。
 *
 * Usage:
 *   npm run quant:build-cusip-bridge                    # 下载最近 1 个数据集
 *   npm run quant:build-cusip-bridge -- --datasets=4    # 用最近 4 个（跨季扩覆盖）
 *   npm run quant:build-cusip-bridge -- --zip=/path/a.zip --zip=/path/b.zip  # 用本地缓存
 *   npm run quant:build-cusip-bridge -- --dry           # 只报不写库
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { SP500_INDEX_CODE } from "../../src/lib/equity/equitySecurities";
import { CURATED_ETFS } from "../../src/lib/equity/etfCatalog";
import {
  classifySecurityType,
  headerIndex,
  isDebtLikeClass,
  isValidCusip,
  parseInfoTableRow,
  splitTsv,
} from "../../src/lib/quant/thirteenF";
import {
  CUSIP_OVERRIDES,
  normalizeIssuerName,
  resolveSymbolCusip,
  type BridgeMatch,
  type IssuerCandidate,
} from "../../src/lib/quant/cusipBridge";
import {
  downloadZip,
  listDatasets,
  streamZipEntry,
  type Dataset,
} from "./lib13f";

const CACHE_DIR = process.env.FUNDING_CACHE_DIR || join(tmpdir(), "funding-13f");
const UPSERT_CHUNK = 1000;

function argValue(name: string): string | undefined {
  const kv = process.argv.find((a) => a.startsWith(`${name}=`));
  return kv ? kv.slice(name.length + 1) : undefined;
}
function argValues(name: string): string[] {
  return process.argv.filter((a) => a.startsWith(`${name}=`)).map((a) => a.slice(name.length + 1));
}
function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

type AccEntry = {
  /** 众数统计（上限 16 个变体）：避免首个脏申报（如无空格/乱填 STOK）污染整个 CUSIP 的规范名 */
  nameCounts: Map<string, number>;
  clsCounts: Map<string, number>;
  accessions: Set<string>;
  lastSeenIso: string;
};

function bumpCount(map: Map<string, number>, val: string) {
  if (!val) return;
  const cur = map.get(val);
  if (cur != null) {
    map.set(val, cur + 1);
  } else if (map.size < 16) {
    map.set(val, 1);
  }
}

function pickMode(map: Map<string, number>): string {
  let best = "";
  let bestCount = -1;
  for (const [k, cnt] of map) {
    if (cnt > bestCount || (cnt === bestCount && k.includes(" ") && !best.includes(" "))) {
      best = k;
      bestCount = cnt;
    }
  }
  return best;
}

/** 从一个 zip 的 INFOTABLE 累积 cusip → 候选（filer 数 = distinct accession 数，名称取众数） */
async function accumulateCandidates(
  zipPath: string,
  endIso: string,
  acc: Map<string, AccEntry>,
): Promise<void> {
  let idx: Map<string, number> | null = null;
  await streamZipEntry(zipPath, "INFOTABLE.tsv", (line, n) => {
    if (n === 0) {
      idx = headerIndex(line);
      return;
    }
    const row = parseInfoTableRow(splitTsv(line), idx!, { includeOptions: true });
    if (!row || !row.cusip) return;
    let e = acc.get(row.cusip);
    if (!e) {
      e = {
        nameCounts: new Map(),
        clsCounts: new Map(),
        accessions: new Set(),
        lastSeenIso: endIso,
      };
      acc.set(row.cusip, e);
    } else if (endIso > e.lastSeenIso) {
      e.lastSeenIso = endIso;
    }
    bumpCount(e.nameCounts, row.nameOfIssuer);
    bumpCount(e.clsCounts, row.titleOfClass);
    e.accessions.add(row.accession);
  });
}

type TargetSymbol = {
  symbol: string;
  name: string;
  isSp500: boolean;
  isEtf: boolean;
  marketCap: number;
};

async function upsertCusipDictionary(
  rows: {
    cusip: string;
    symbol: string | null;
    nameOfIssuer: string;
    titleOfClass: string | null;
    securityType: string;
    matchMethod: string;
    matchScore: number | null;
    filerCount: number;
    lastSeenIso: string | null;
  }[],
): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK);
    const values = chunk.map(
      (r) =>
        Prisma.sql`(${r.cusip}, ${r.symbol}, ${r.nameOfIssuer.slice(0, 256)}, ${r.titleOfClass?.slice(0, 128) ?? null}, ${r.securityType}, ${r.matchMethod}, ${r.matchScore}, ${r.filerCount}, ${r.lastSeenIso ? Prisma.sql`${new Date(`${r.lastSeenIso}T00:00:00.000Z`)}::date` : Prisma.sql`NULL`}, CURRENT_TIMESTAMP)`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "mds"."sec_cusip_security"
        ("cusip","symbol","name_of_issuer","title_of_class","security_type","match_method","match_score","filer_count","last_seen_period","updated_at")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("cusip") DO UPDATE SET
        "symbol" = EXCLUDED."symbol",
        "name_of_issuer" = EXCLUDED."name_of_issuer",
        "title_of_class" = COALESCE(EXCLUDED."title_of_class", "mds"."sec_cusip_security"."title_of_class"),
        "security_type" = EXCLUDED."security_type",
        "match_method" = EXCLUDED."match_method",
        "match_score" = EXCLUDED."match_score",
        "filer_count" = GREATEST(EXCLUDED."filer_count", "mds"."sec_cusip_security"."filer_count"),
        "last_seen_period" = GREATEST(EXCLUDED."last_seen_period", "mds"."sec_cusip_security"."last_seen_period"),
        "updated_at" = CURRENT_TIMESTAMP
    `;
  }
  return written;
}

async function main() {
  const t0 = Date.now();
  const dry = argFlag("--dry");
  const localZips = argValues("--zip");
  const nDatasets = Math.max(1, Number(argValue("--datasets") ?? 1) || 1);

  // 1) 收集要扫描的 zip
  const sources: { zipPath: string; endIso: string }[] = [];
  if (localZips.length) {
    const fallbackIso = new Date().toISOString().slice(0, 10);
    for (const zp of localZips) sources.push({ zipPath: zp, endIso: fallbackIso });
  } else {
    const all = await listDatasets();
    if (!all.length) throw new Error("SEC 13F 索引页无数据集链接");
    const picked: Dataset[] = all.slice(-nDatasets);
    console.log(`将扫描 ${picked.length} 个数据集：${picked.map((d) => d.name).join(", ")}`);
    for (const ds of picked) {
      console.log(`  下载/缓存 ${ds.name} …`);
      const zipPath = await downloadZip(ds, CACHE_DIR);
      sources.push({ zipPath, endIso: ds.endIso });
    }
  }

  // 2) 累积候选 CUSIP
  const acc = new Map<string, AccEntry>();
  for (const s of sources) {
    console.log(`  扫描 INFOTABLE：${s.zipPath} …`);
    await accumulateCandidates(s.zipPath, s.endIso, acc);
  }
  const validEntries = [...acc.entries()]
    .filter(([cusip]) => isValidCusip(cusip))
    .map(([cusip, e]) => [
      cusip,
      {
        name: pickMode(e.nameCounts),
        cls: pickMode(e.clsCounts),
        accessions: e.accessions,
        lastSeenIso: e.lastSeenIso,
      },
    ] as const);
  const candidates: IssuerCandidate[] = validEntries
    .filter(([, e]) => !isDebtLikeClass(e.cls, e.name))
    .map(([cusip, e]) => ({
      cusip,
      nameOfIssuer: e.name,
      titleOfClass: e.cls,
      filerCount: e.accessions.size,
    }));
  console.log(`候选证券（有效非债 CUSIP）：${candidates.length}（有效总计 ${validEntries.length} / 原始 ${acc.size}）`);

  const firstTok = (name: string): string => normalizeIssuerName(name).split(" ")[0] ?? "";
  const byFirstToken = new Map<string, IssuerCandidate[]>();
  for (const c of candidates) {
    const first = firstTok(c.nameOfIssuer);
    (byFirstToken.get(first) ?? byFirstToken.set(first, []).get(first)!).push(c);
  }

  // 3) 加载匹配宇宙：SP500 历史成分 + 全美股 equity_security + 精选 ETF
  const [sp500Rows, allSecRows] = await Promise.all([
    prisma.$queryRawUnsafe<{ symbol: string }[]>(
      `SELECT DISTINCT symbol FROM mds.index_constituent WHERE index_code = '${SP500_INDEX_CODE}'`,
    ),
    prisma.equitySecurity.findMany({
      select: { symbol: true, name: true, marketCap: true },
    }),
  ]);
  const sp500Set = new Set(sp500Rows.map((r) => r.symbol.toUpperCase()));
  const secSet = new Set(allSecRows.map((r) => r.symbol.toUpperCase()));
  const etfSet = new Set(CURATED_ETFS.map((e) => e.symbol.toUpperCase()));

  const targets: TargetSymbol[] = allSecRows
    .filter((r) => r.name)
    .map((r) => ({
      symbol: r.symbol,
      name: r.name,
      isSp500: sp500Set.has(r.symbol.toUpperCase()),
      isEtf: false,
      marketCap: r.marketCap ?? 0,
    }));
  for (const etf of CURATED_ETFS) {
    if (!secSet.has(etf.symbol.toUpperCase())) {
      targets.push({
        symbol: etf.symbol,
        name: etf.name,
        isSp500: false,
        isEtf: true,
        marketCap: 1e12, // ETF 优先于同名微小盘股
      });
    }
  }
  // 匹配优先级：SP500 成分 > ETF > 高市值全美股 > 代码字典序
  targets.sort(
    (a, b) =>
      Number(b.isSp500) - Number(a.isSp500) ||
      Number(b.isEtf) - Number(a.isEtf) ||
      b.marketCap - a.marketCap ||
      a.symbol.localeCompare(b.symbol),
  );
  console.log(
    `目标宇宙：全美股 ${allSecRows.length} 只（含 SP500 历史 ${sp500Set.size}）+ 精选 ETF ${CURATED_ETFS.length} 只 = ${targets.length} 只`,
  );

  // 4) 匹配（CUSIP 冲突保护：每个 CUSIP 只归属优先级最高的单个 symbol）
  const candByCusip = new Map(candidates.map((c) => [c.cusip, c]));
  const claimedCusip = new Map<string, { target: TargetSymbol; match: BridgeMatch }>();
  const matches: (BridgeMatch & { isSp500: boolean; isEtf: boolean })[] = [];
  const unmatchedSp500: string[] = [];

  for (const u of targets) {
    const symUp = u.symbol.toUpperCase();
    const ov = CUSIP_OVERRIDES[symUp];
    let match: BridgeMatch | null = null;
    if (ov) {
      const c = candByCusip.get(ov);
      match = {
        symbol: u.symbol,
        cusip: ov,
        matchedName: c?.nameOfIssuer ?? "(override)",
        titleOfClass: c?.titleOfClass ?? "",
        score: 1,
        method: "class-hint",
      };
    } else {
      const minScore = u.isSp500 || u.isEtf ? 0.6 : 0.72;
      const pool = byFirstToken.get(firstTok(u.name)) ?? [];
      match =
        resolveSymbolCusip(u.symbol, u.name, pool, minScore) ??
        (u.isSp500 || u.isEtf ? resolveSymbolCusip(u.symbol, u.name, candidates, minScore) : null);
    }

    if (!match) {
      if (u.isSp500) unmatchedSp500.push(u.symbol);
      continue;
    }

    const prevClaim = claimedCusip.get(match.cusip);
    if (prevClaim) {
      // 已被更高优先级的标的认领，跳过防止冲突
      continue;
    }
    claimedCusip.set(match.cusip, { target: u, match });
    matches.push({ ...match, isSp500: u.isSp500, isEtf: u.isEtf });
  }

  // 5) 回填 mds.sec_cusip_security + mds.equity_security.cusip
  if (!dry) {
    // 5a) 构造完整 CUSIP 主字典（含已匹配 + 未匹配有效 CUSIP + 纯 override）
    const dictMap = new Map<
      string,
      {
        cusip: string;
        symbol: string | null;
        nameOfIssuer: string;
        titleOfClass: string | null;
        securityType: string;
        matchMethod: string;
        matchScore: number | null;
        filerCount: number;
        lastSeenIso: string | null;
      }
    >();

    for (const [cusip, e] of validEntries) {
      const claim = claimedCusip.get(cusip);
      const isEtf = claim ? claim.target.isEtf || etfSet.has(claim.match.symbol.toUpperCase()) : false;
      const method = claim
        ? CUSIP_OVERRIDES[claim.match.symbol.toUpperCase()] === cusip
          ? "override"
          : claim.match.method
        : "unmatched";
      dictMap.set(cusip, {
        cusip,
        symbol: claim?.match.symbol ?? null,
        nameOfIssuer: e.name || cusip,
        titleOfClass: e.cls || null,
        securityType: classifySecurityType(e.cls, isEtf),
        matchMethod: method,
        matchScore: claim?.match.score ?? null,
        filerCount: e.accessions.size,
        lastSeenIso: e.lastSeenIso,
      });
    }
    for (const m of matches) {
      if (!dictMap.has(m.cusip)) {
        dictMap.set(m.cusip, {
          cusip: m.cusip,
          symbol: m.symbol,
          nameOfIssuer: m.matchedName,
          titleOfClass: m.titleOfClass || null,
          securityType: m.isEtf ? "etf" : "common",
          matchMethod: "override",
          matchScore: m.score,
          filerCount: 0,
          lastSeenIso: null,
        });
      }
    }

    const dictWritten = await upsertCusipDictionary([...dictMap.values()]);
    console.log(`写入 mds.sec_cusip_security：${dictWritten} 行（总字典 ${dictMap.size} 条）`);

    // 5b) 回填 equity_security.cusip（仅限 equity_security 已有标的，不插 ETF）
    const equityMatches = matches.filter((m) => !m.isEtf);
    let secUpdated = 0;
    for (let i = 0; i < equityMatches.length; i += 500) {
      const batch = equityMatches.slice(i, i + 500);
      const values = batch.map((m) => Prisma.sql`(${m.symbol}, ${m.cusip})`);
      secUpdated += await prisma.$executeRaw`
        UPDATE "mds"."equity_security" AS es
        SET "cusip" = v.cusip, "updated_at" = CURRENT_TIMESTAMP
        FROM (VALUES ${Prisma.join(values)}) AS v(symbol, cusip)
        WHERE es."symbol" = v.symbol
      `;
    }
    console.log(`回填 mds.equity_security.cusip：${secUpdated} 行`);

    // 5c) 同步回填 mds.institutional_holding 中已有但 symbol 尚空的记录（避免重拉 zip/XML）
    const holdingBackfilled = await prisma.$executeRaw`
      UPDATE "mds"."institutional_holding" AS ih
      SET "symbol" = cs."symbol", "updated_at" = CURRENT_TIMESTAMP
      FROM "mds"."sec_cusip_security" AS cs
      WHERE ih."cusip" = cs."cusip"
        AND cs."symbol" IS NOT NULL
        AND ih."symbol" IS DISTINCT FROM cs."symbol"
    `;
    console.log(`回填 mds.institutional_holding.symbol：${holdingBackfilled} 行`);
  }

  // 6) 报表
  const spMatched = matches.filter((m) => m.isSp500).length;
  const etfMatched = matches.filter((m) => m.isEtf).length;
  const nonSpMatched = matches.filter((m) => !m.isSp500 && !m.isEtf).length;
  const byMethod = matches.reduce<Record<string, number>>((a, m) => {
    a[m.method] = (a[m.method] ?? 0) + 1;
    return a;
  }, {});
  console.log("\n===== CUSIP 桥覆盖率 =====");
  console.log(`总匹配：${matches.length}/${targets.length}`);
  console.log(
    `  SP500 历史：${spMatched}/${sp500Set.size} = ${sp500Set.size ? ((spMatched / sp500Set.size) * 100).toFixed(1) : "0.0"}%`,
  );
  console.log(`  精选 ETF  ：${etfMatched}/${CURATED_ETFS.length}`);
  console.log(`  其余美股  ：${nonSpMatched}`);
  console.log(`  按方法    ：${JSON.stringify(byMethod)}`);
  if (unmatchedSp500.length) {
    console.log(
      `未匹配 SP500（${unmatchedSp500.length} 只）：${unmatchedSp500.slice(0, 40).join(", ")}${unmatchedSp500.length > 40 ? " …" : ""}`,
    );
  }

  const spotSymbols = ["AAPL", "MSFT", "GOOGL", "GOOG", "BRK-B", "AMZN", "NVDA", "JPM", "XOM", "META", "LLY", "SPY", "QQQ", "VTI"];
  console.log(`\n抽查：`);
  for (const s of spotSymbols) {
    const m = matches.find((x) => x.symbol === s);
    console.log(`  ${s.padEnd(7)} ${m ? `${m.cusip} ${m.matchedName} [${m.titleOfClass}] (${m.method})` : "未匹配"}`);
  }

  console.log(`\n耗时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
