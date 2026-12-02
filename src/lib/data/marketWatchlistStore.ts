import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { mergeWatchlistBackup, normalizeWatchlistTabOrder, orderWatchlistStocks, type WatchlistBackup } from "./marketWatchlist";
import type { SymbolSearchItem } from "./symbolSearchTypes";

export class WatchlistStoreError extends Error {
  constructor(public readonly code: "GROUP_NOT_FOUND" | "WATCHLIST_TOO_LARGE", message: string) { super(message); }
}

export async function listMarketWatchlist(userId: string, maxRows?: number, db: Prisma.TransactionClient = prisma) {
  const [stocks, groups, user] = await Promise.all([db.userMarketWatchlistItem.findMany({
    where: { userId }, take: maxRows === undefined ? undefined : maxRows + 1,
    select: { symbol: true, name: true, exchange: true, groupId: true },
    orderBy: [{ createdAt: "asc" }, { symbol: "asc" }],
  }), db.userMarketWatchlistGroup.findMany({ where: { userId }, take: maxRows === undefined ? undefined : maxRows + 1, select: { id: true, name: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }), db.user.findUnique({ where: { id: userId }, select: { marketWatchlistTabOrder: true, marketWatchlistStockOrder: true } })]);
  if (maxRows !== undefined && (stocks.length > maxRows || groups.length > maxRows)) {
    throw new WatchlistStoreError("WATCHLIST_TOO_LARGE", "自选股数量超过 AI 查询范围，请在网站查看");
  }
  return { stocks: orderWatchlistStocks(stocks, user?.marketWatchlistStockOrder), groups, tabOrder: normalizeWatchlistTabOrder(groups, user?.marketWatchlistTabOrder) };
}

/** Batch insert uses the website's one-row-per-user-and-symbol constraint. */
export async function addMarketWatchlistItems(userId: string, stocks: SymbolSearchItem[], groupId: string | null) {
  return prisma.$transaction(async tx => {
    if (groupId) {
      const group = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM public."UserMarketWatchlistGroup"
        WHERE "userId" = ${userId} AND id = ${groupId} FOR KEY SHARE
      `;
      if (!group.length) throw new WatchlistStoreError("GROUP_NOT_FOUND", "未找到你自己的自选分组");
    }
    const inserted = await tx.userMarketWatchlistItem.createManyAndReturn({
      data: stocks.map(({ symbol, name, exchange }) => ({ userId, symbol, name, exchange, groupId })),
      skipDuplicates: true, select: { symbol: true },
    });
    const created = new Set(inserted.map(row => row.symbol));
    return stocks.map(({ symbol }) => ({ symbol, added: created.has(symbol) }));
  }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003" && groupId) {
      throw new WatchlistStoreError("GROUP_NOT_FOUND", "自选分组已变化，请重新读取");
    }
    throw error;
  });
}

export async function importMarketWatchlist(userId: string, backup: WatchlistBackup) {
  return prisma.$transaction(async (tx) => {
    const state = await listMarketWatchlist(userId, undefined, tx);
    const { next, addedGroups, addedStocks } = mergeWatchlistBackup(state, backup, randomUUID);
    if (addedGroups.length) {
      await tx.userMarketWatchlistGroup.createMany({ data: addedGroups.map((group) => ({ userId, ...group })) });
    }
    if (addedStocks.length) {
      await tx.userMarketWatchlistItem.createMany({ data: addedStocks.map((stock) => ({ userId, ...stock })) });
    }
    if (addedGroups.length || addedStocks.length) {
      await tx.user.update({
        where: { id: userId },
        data: { marketWatchlistTabOrder: next.tabOrder, marketWatchlistStockOrder: next.stocks.map((stock) => stock.symbol) },
      });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
