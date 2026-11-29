import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeWatchlistBackup, parseWatchlistBackup, orderWatchlistStocks, validateWatchlistStockOrder, mergeVisibleStockOrder, normalizeWatchlistTabOrder, validateWatchlistTabOrder, applyWatchlistGroupChange, parseWatchlistGroupName, parseWatchlistItem, parseWatchlistSymbol, type WatchlistData } from "./marketWatchlist";

test("股票排序保留名称和分组，新增股票追加，过期代码与重复偏好被忽略", () => {
  const stocks = ["AAPL", "MSFT", "NVDA"].map(symbol => ({ symbol, name: symbol, exchange: "NASDAQ", groupId: "g1" }));
  const ordered = orderWatchlistStocks(stocks, ["MSFT", "deleted", "MSFT", "AAPL"]);
  assert.deepEqual(ordered.map(stock => stock.symbol), ["MSFT", "AAPL", "NVDA"]);
  assert.equal(ordered[0], stocks[1]);
  assert.deepEqual(stocks.map(stock => stock.symbol), ["AAPL", "MSFT", "NVDA"]);
  for (const order of [null, ["AAPL"], ["AAPL", "MSFT", "MSFT"], ["AAPL", "MSFT", "OTHER-USER"]]) assert.throws(() => validateWatchlistStockOrder(stocks, order));
});

test("分组内股票排序仅交换该组槽位，不移动其他组的股票", () => {
  const stocks = ["AAPL", "JPM", "MSFT", "BAC", "NVDA"].map(symbol => ({ symbol, name: symbol, exchange: "" }));
  assert.deepEqual(mergeVisibleStockOrder(stocks, ["NVDA", "AAPL", "MSFT"]), ["NVDA", "JPM", "AAPL", "BAC", "MSFT"]);
  assert.deepEqual(validateWatchlistStockOrder(stocks, ["BAC", "NVDA", "MSFT", "JPM", "AAPL"]), ["BAC", "NVDA", "MSFT", "JPM", "AAPL"]);
});

test("自选股接受股票、指数、外汇及期货代码并统一大小写", () => {
  for (const [raw, expected] of [[" aapl ", "AAPL"], ["brk-b", "BRK-B"], ["^gspc", "^GSPC"], ["eurusd=x", "EURUSD=X"], ["cl=f", "CL=F"]]) {
    assert.equal(parseWatchlistSymbol(raw), expected);
  }
});

test("全部和未分组可排序，新增或删除分组不破坏其他标签顺序", () => {
  const groups = [{ id: "g1", name: "科技" }, { id: "g2", name: "金融" }];
  assert.deepEqual(validateWatchlistTabOrder(groups, ["g1", "", "g2", "all"]), ["g1", "", "g2", "all"]);
  assert.deepEqual(normalizeWatchlistTabOrder(groups, ["", "all", "deleted", "g1", "g1"]), ["", "all", "g1", "g2"]);
  const state: WatchlistData = { groups, stocks: [] };
  const changed = applyWatchlistGroupChange(state, { action: "reorderGroups", order: ["g2", "g1", "all", ""] });
  assert.deepEqual(changed.tabOrder, ["g2", "g1", "all", ""]);
  assert.deepEqual(state.groups, groups);
  for (const order of [null, ["all", ""], ["all", "", "g1", "g1"], ["all", "", "g1", "foreign-user-group"]]) assert.throws(() => validateWatchlistTabOrder(groups, order));
});

test("分组改名保留归属，删除分组保留股票并移回未分组", () => {
  const state: WatchlistData = { groups: [{ id: "g1", name: "科技" }], stocks: [{ symbol: "AAPL", name: "Apple", exchange: "NASDAQ", groupId: "g1" }, { symbol: "MSFT", name: "Microsoft", exchange: "NASDAQ", groupId: null }] };
  const renamed = applyWatchlistGroupChange(state, { action: "renameGroup", groupId: "g1", name: " 科技成长 " });
  assert.equal(renamed.groups[0].name, "科技成长");
  assert.equal(renamed.stocks[0].groupId, "g1");
  const deleted = applyWatchlistGroupChange(renamed, { action: "deleteGroup", groupId: "g1" });
  assert.equal(deleted.groups.length, 0);
  assert.equal(deleted.stocks.length, 2);
  assert.ok(deleted.stocks.every((stock) => stock.groupId === null));
  assert.equal(state.groups[0].name, "科技");
});

test("分组限制名称，防止重复或无效分组", () => {
  for (const value of [null, "", " ", "未分组", "全部", "A".repeat(31)]) assert.throws(() => parseWatchlistGroupName(value));
  const state: WatchlistData = { groups: [{ id: "g1", name: "科技" }], stocks: [{ symbol: "AAPL", name: "Apple", exchange: "NASDAQ" }] };
  assert.throws(() => applyWatchlistGroupChange(state, { action: "createGroup", groupId: "g2", name: "科技" }));
  assert.throws(() => applyWatchlistGroupChange(state, { action: "moveStock", groupId: "other", symbol: "AAPL" }));
  assert.throws(() => applyWatchlistGroupChange(state, { action: "deleteGroup", groupId: null }));
  assert.equal(applyWatchlistGroupChange(state, { action: "moveStock", groupId: "g1", symbol: "AAPL" }).stocks[0].groupId, "g1");
});

test("拒绝缺失或异常代码，避免删除请求退化为全列表删除", () => {
  for (const raw of [undefined, null, {}, "", "   ", "A".repeat(65), "<script>", "AAPL?x=1"]) {
    assert.throws(() => parseWatchlistSymbol(raw));
  }
});

test("条目校验限制字段类型及长度，并丢弃客户端提供的所属用户字段", () => {
  assert.deepEqual(parseWatchlistItem({ symbol: "aapl", name: " Apple Inc. ", exchange: " NASDAQ ", userId: "other-user" }), { symbol: "AAPL", name: "Apple Inc.", exchange: "NASDAQ" });
  for (const item of [null, [], { symbol: "AAPL", name: "", exchange: "" }, { symbol: "AAPL", name: "A".repeat(201), exchange: "" }, { symbol: "AAPL", name: "Apple", exchange: "A".repeat(101) }, { symbol: "AAPL", name: 123, exchange: "" }]) {
    assert.throws(() => parseWatchlistItem(item));
  }
});

test("自选股备份恢复标的和标签顺序，并对标的代码去重", () => {
  const backup = parseWatchlistBackup({
    version: 1,
    groups: [{ id: "tech", name: "科技" }],
    tabOrder: ["tech", "", "all"],
    stocks: [
      { symbol: "msft", name: "Microsoft", exchange: "NASDAQ", groupId: "tech" },
      { symbol: "MSFT", name: "Duplicate", exchange: "" },
      { symbol: "^GSPC", name: "S&P 500", exchange: "" },
    ],
  });
  const { next } = mergeWatchlistBackup({ stocks: [], groups: [] }, backup, () => "new-tech");
  assert.deepEqual(next.tabOrder, ["new-tech", "", "all"]);
  assert.deepEqual(next.stocks.map(({ symbol, groupId }) => [symbol, groupId]), [["MSFT", "new-tech"], ["^GSPC", null]]);
  assert.deepEqual(parseWatchlistBackup({ ...next, version: 1 }).stocks, next.stocks);
});

test("合并自选股备份复用同名分组并保留已有标的归属", () => {
  const state: WatchlistData = {
    stocks: [{ symbol: "AAPL", name: "Apple", exchange: "NASDAQ", groupId: null }],
    groups: [{ id: "local-tech", name: "科技" }],
    tabOrder: ["all", "local-tech", ""],
  };
  const backup = parseWatchlistBackup({
    version: 1,
    groups: [{ id: "remote-tech", name: "科技" }, { id: "remote-finance", name: "金融" }],
    tabOrder: ["remote-finance", "all", "remote-tech", ""],
    stocks: [
      { symbol: "AAPL", name: "Apple backup", exchange: "NASDAQ", groupId: "remote-tech" },
      { symbol: "MSFT", name: "Microsoft", exchange: "NASDAQ", groupId: "remote-tech" },
    ],
  });
  const result = mergeWatchlistBackup(state, backup, () => "new-finance");
  assert.deepEqual(result.addedGroups, [{ id: "new-finance", name: "金融" }]);
  assert.deepEqual(result.addedStocks.map(({ symbol, groupId }) => [symbol, groupId]), [["MSFT", "local-tech"]]);
  assert.deepEqual(result.next.stocks[0], state.stocks[0]);
  assert.deepEqual(result.next.tabOrder, ["all", "local-tech", "", "new-finance"]);
  const retry = mergeWatchlistBackup(result.next, backup, () => { throw new Error("Unexpected new group"); });
  assert.deepEqual(retry.addedStocks, []);
  assert.deepEqual(retry.addedGroups, []);
});

test("自选股导入拒绝未知版本、悬空分组和无效标签顺序", () => {
  const base = { version: 1, groups: [], tabOrder: ["all", ""], stocks: [] };
  assert.throws(() => parseWatchlistBackup({ ...base, version: 2 }));
  assert.throws(() => parseWatchlistBackup({ ...base, stocks: [{ symbol: "AAPL", name: "Apple", exchange: "", groupId: "missing" }] }));
  assert.throws(() => parseWatchlistBackup({ ...base, tabOrder: ["all", "all"] }));
});
