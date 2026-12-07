/**
 * 刷新提交进 git 的美股 ETF 离线目录快照 `src/lib/equity/data/us-etf-directory.json`。
 *
 * 来源：Nasdaq Trader 官方公开文件 `nasdaqlisted.txt` + `otherlisted.txt`（ETF=Y），
 * 供 `queryStockData(..., { dbOnly: true })`（Research MCP / 离线验收）和冷启动兜底识别 ETF，
 * 不向 `mds.equity_security`（SEC 上市公司主表）混入基金条目。
 *
 * Usage:
 *   npm run equity:refresh-etf-directory
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadNasdaqSymbolDirectory } from "../../src/lib/equity/nasdaqSymbolDirectory";

const SNAPSHOT_PATH = join(process.cwd(), "src/lib/equity/data/us-etf-directory.json");

async function main() {
  const all = await loadNasdaqSymbolDirectory();
  const etfs = all
    .filter((item) => item.type === "ETF")
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  if (etfs.length < 1000) {
    throw new Error(`ETF 目录数量异常: ${etfs.length}（期望 >= 1000）`);
  }
  const sanitize = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim();
  const snapshot = {
    source: "nasdaqtrader:nasdaqlisted.txt+otherlisted.txt (ETF=Y)",
    generatedAt: new Date().toISOString().slice(0, 10),
    count: etfs.length,
    /** 单字符串 TSV（symbol\tname\texchange），避免 TS 对数千元组做字面量类型推导 */
    tsv: etfs.map((e) => `${sanitize(e.symbol)}\t${sanitize(e.name)}\t${sanitize(e.exchange)}`).join("\n"),
  };
  writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot) + "\n", "utf8");
  console.log(`[refresh-etf-directory] 已写入 ${SNAPSHOT_PATH}（${etfs.length} 只美股 ETF）`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
