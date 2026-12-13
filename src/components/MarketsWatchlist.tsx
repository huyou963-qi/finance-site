"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { marketSymbolLabel } from "@/lib/data/marketInstruments";
import { useMarketsWatchlist } from "@/hooks/useMarketsWatchlist";
import { normalizeWatchlistTabOrder, parseWatchlistBackup, WATCHLIST_BACKUP_MAX_BYTES, type WatchlistBackup, type WatchlistGroup, type WatchlistGroupChange } from "@/lib/data/marketWatchlist";
import { MarketDrawingOwnerContext } from "@/hooks/useMarketDrawings";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useMarketQuotes } from "@/hooks/useMarketQuotes";
import { useWatchlistStockSort } from "@/hooks/useWatchlistStockSort";
import { useTr } from "@/i18n/TextProvider";

function WatchlistChevron({ collapsed }: { collapsed: boolean }) {
  return <svg viewBox="0 0 10 14" className="h-3 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={collapsed ? "M3.5 2.5 7.5 7l-4 4.5" : "M6.5 2.5 2.5 7l4 4.5"} /></svg>;
}

const HANDLE_CLASS = "absolute left-1/2 top-1/2 z-10 flex h-7 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-sm border border-fs-border/70 bg-fs-elevated text-fs-muted shadow-sm transition hover:border-fs-accent hover:bg-fs-accent-soft hover:text-fs-text";

function GroupEditor({ group, disabled, onChange }: { group: WatchlistGroup; disabled: boolean; onChange: (change: WatchlistGroupChange) => Promise<boolean> }) {
  const tr = useTr();
  const [name, setName] = useState(group.name);
  const [deleting, setDeleting] = useState(false);
  return <div className="space-y-1">
    <form onSubmit={(event) => { event.preventDefault(); void onChange({ action: "renameGroup", groupId: group.id, name }); }} className="flex items-center gap-1">
      <input aria-label={tr("编辑组名 {name}", { name: group.name })} value={name} onChange={(event) => setName(event.target.value)} maxLength={30} disabled={disabled} className="min-w-0 flex-1 rounded border border-fs-border bg-fs-bg px-2 py-1 text-xs" />
      <button disabled={disabled || !name.trim() || name.trim() === group.name} className="min-h-8 px-1 text-xs text-fs-accent-text">{tr("保存")}</button>
      <button type="button" disabled={disabled} onClick={() => setDeleting((value) => !value)} aria-label={tr("删除分组 {name}", { name: group.name })} className="min-h-8 px-1 text-xs text-fs-muted">{tr("删除")}</button>
    </form>
    {deleting ? <div className="rounded border border-fs-border p-2 text-xs"><p>{tr("删除后，组内股票移回未分组。")}</p><button disabled={disabled} onClick={() => void onChange({ action: "deleteGroup", groupId: group.id })} className="mr-3 min-h-8 text-fs-negative">{tr("确认删除分组")}</button><button onClick={() => setDeleting(false)} className="min-h-8 text-fs-muted">{tr("取消")}</button></div> : null}
  </div>;
}

export function MarketsWatchlist({ children, toolbar, symbol, name, canAddCurrent, onSelect, rightPanel, rightPanelOpenVersion = 0 }: {
  children: ReactNode;
  toolbar: ReactNode;
  symbol: string;
  name?: string;
  canAddCurrent: boolean;
  onSelect: (symbol: string, name?: string) => void;
  rightPanel?: ReactNode;
  rightPanelOpenVersion?: number;
}) {
  const tr = useTr();
  const [open, setOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const [mobileTab, setMobileTab] = useState<"watchlist" | "chart" | "details">("chart");
  const [rightOpen, setRightOpen] = useState(true);
  const [rightWidth, setRightWidth] = useState(320);
  const isMobile = useIsMobile();
  const panelOpen = isMobile ? mobileTab === "watchlist" : open;
  const hasRightPanel = Boolean(rightPanel);
  const detailsOpen = hasRightPanel && (isMobile ? mobileTab === "details" : rightOpen);
  useEffect(() => {
    if (hasRightPanel) {
      setRightOpen(true);
      if (isMobile) setMobileTab("details");
    } else {
      setMobileTab(tab => tab === "details" ? "chart" : tab);
    }
  }, [hasRightPanel, isMobile, rightPanelOpenVersion]);
  const { stocks, groups, tabOrder, ready, userId, saving, error: storageError, reload, change, changeGroup, reorderStocks, importBackup } = useMarketsWatchlist();
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);
  const [draggingTab, setDraggingTab] = useState<string | null>(null);
  const orderedIds = normalizeWatchlistTabOrder(groups, draftOrder ?? tabOrder);
  const tabNames = new Map([...[{ id: "all", name: tr("全部") }, { id: "", name: tr("未分组") }], ...groups].map((group) => [group.id, group.name]));
  const tabDragCleanup = useRef<(() => void) | null>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const [selectedGroup, setSelectedGroup] = useState("all");
  const [managing, setManaging] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [preview, setPreview] = useState<{ backup: WatchlistBackup; userId: string | null } | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [fileError, setFileError] = useState("");
  const [notice, setNotice] = useState("");
  const [movingStock, setMovingStock] = useState<string | null>(null);
  const [removingStock, setRemovingStock] = useState<string | null>(null);
  const activeGroup = selectedGroup === "all" || selectedGroup === "" || groups.some((group) => group.id === selectedGroup) ? selectedGroup : "all";
  const stockSort = useWatchlistStockSort(stocks, activeGroup, userId, ready, saving, reorderStocks);
  const visibleStocks = stockSort.visible;
  const counts = new Map<string, number>();
  for (const stock of stocks) {
    const id = stock.groupId ?? "";
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  counts.set("all", stocks.length);
  const currentPreview = preview?.userId === userId ? preview?.backup : null;
  const existingSymbols = new Set(stocks.map((stock) => stock.symbol));
  const existingGroups = new Set(groups.map((group) => group.name));
  const newStocks = currentPreview?.stocks.filter((stock) => !existingSymbols.has(stock.symbol)).length ?? 0;
  const newGroups = currentPreview?.groups.filter((group) => !existingGroups.has(group.name)).length ?? 0;
  const quotes = useMarketQuotes(visibleStocks.map(stock => stock.symbol).sort(), ready && panelOpen);

  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const resizeCleanup = useRef<(() => void) | null>(null);

  useEffect(() => () => resizeCleanup.current?.(), []);
  useEffect(() => () => tabDragCleanup.current?.(), []);

  useEffect(() => {
    if (!panelOpen || managing) return;
    const nav = tabsRef.current;
    const activeTab = nav?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!nav || !activeTab) return;
    const bounds = nav.getBoundingClientRect();
    const tabBounds = activeTab.getBoundingClientRect();
    if (tabBounds.left < bounds.left) nav.scrollLeft += tabBounds.left - bounds.left;
    else if (tabBounds.right > bounds.right) nav.scrollLeft += tabBounds.right - bounds.right;
  }, [activeGroup, managing, panelOpen, tabOrder]);

  async function saveOrder(order: string[]) {
    setDraftOrder(order);
    try { await changeGroup({ action: "reorderGroups", order }); }
    finally { setDraftOrder(null); }
  }

  function shiftTab(id: string, delta: number) {
    const index = orderedIds.indexOf(id);
    const destination = index + delta;
    if (index < 0 || destination < 0 || destination >= orderedIds.length) return;
    const next = [...orderedIds];
    next.splice(index, 1);
    next.splice(destination, 0, id);
    void saveOrder(next);
  }

  function startTabDrag(event: React.PointerEvent<HTMLButtonElement>, id: string) {
    if (!ready || saving || event.button !== 0) return;
    event.preventDefault();
    tabDragCleanup.current?.();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const original = [...orderedIds];
    let order = [...original];
    let moved = false;
    const handle = event.currentTarget;
    handle.setPointerCapture(pointerId);
    setDraggingTab(id);
    const cleanup = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      setDraggingTab(null);
      tabDragCleanup.current = null;
    };
    const cancel = () => { cleanup(); setDraftOrder(null); };
    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (!moved && Math.hypot(pointer.clientX - startX, pointer.clientY - startY) < 5) return;
      moved = true;
      const nav = tabsRef.current;
      const target = document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest<HTMLElement>("[data-watchlist-tab]");
      const targetId = target?.dataset.watchlistTab;
      if (!target || targetId === undefined || targetId === id || !nav?.contains(target)) return;
      const from = order.indexOf(id);
      const to = order.indexOf(targetId);
      if (from < 0 || to < 0) return;
      order.splice(from, 1);
      order.splice(to, 0, id);
      setDraftOrder([...order]);
    };
    const finish = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      cleanup();
      if (moved && order.some((item, index) => item !== original[index])) void saveOrder(order);
      else setDraftOrder(null);
    };
    tabDragCleanup.current = cancel;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
  }

  useEffect(() => {
    if (panelOpen) {
      closeRef.current?.focus();
      void reload();
    }
  }, [panelOpen, reload]);

  async function addCurrent() {
    if (!canAddCurrent || !symbol || existingSymbols.has(symbol)) return;
    setNotice("");
    if (await change({ symbol, name: name ?? symbol, exchange: "" }, false, activeGroup === "all" ? null : activeGroup || null)) {
      setNotice(tr("已添加 {symbol}", { symbol: marketSymbolLabel(symbol) }));
    }
  }

  function exportBackup() {
    const backup: WatchlistBackup = { version: 1, groups, stocks, tabOrder: normalizeWatchlistTabOrder(groups, tabOrder) };
    const file = new Blob([JSON.stringify(backup)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "gekkotech-watchlist.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function readBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setPreview(null);
    setFileError("");
    setNotice("");
    if (file.size > WATCHLIST_BACKUP_MAX_BYTES) {
      setFileError(tr("自选股备份文件超过 5 MB"));
      return;
    }
    setReadingFile(true);
    try {
      const contents = JSON.parse(await file.text()) as unknown;
      setPreview({ backup: parseWatchlistBackup(contents), userId });
    } catch {
      setFileError(tr("无法读取自选股备份，请选择从自选股导出的 JSON 文件。"));
    } finally {
      setReadingFile(false);
    }
  }

  async function confirmImport() {
    if (!currentPreview) return;
    setNotice("");
    if (await importBackup(currentPreview)) {
      setPreview(null);
      setTransferOpen(false);
      setNotice(tr("自选股导入完成"));
    }
  }

  function close() {
    setRemovingStock(null);
    setMovingStock(null);
    if (isMobile) setMobileTab("chart");
    else setOpen(false);
    window.requestAnimationFrame(() => toggleRef.current?.focus());
  }

  function startResize(event: React.MouseEvent, side: "left" | "right" = "left") {
    event.preventDefault();
    resizeCleanup.current?.();
    const startX = event.clientX;
    const startWidth = side === "right" ? rightWidth : sidebarWidth;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    const move = (moveEvent: MouseEvent) => {
      const width = Math.min(520, Math.max(200, startWidth + (moveEvent.clientX - startX) * (side === "right" ? -1 : 1)));
      if (side === "right") setRightWidth(width); else setSidebarWidth(width);
    };
    const cleanup = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", cleanup);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      resizeCleanup.current = null;
    };
    resizeCleanup.current = cleanup;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", cleanup);
  }

  const currentAdded = existingSymbols.has(symbol);
  const destination = tabNames.get(activeGroup === "all" ? "" : activeGroup) ?? tr("未分组");

  const panel = (
    <aside id="markets-watchlist-panel" aria-label={tr("行情自选股")} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } }} className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-fs-bg" style={isMobile ? { flex: "1 1 auto", width: "100%" } : { width: sidebarWidth, maxWidth: 520 }}>
      <header className="shrink-0 space-y-2.5 border-b border-fs-border bg-fs-bg px-2 pt-2 md:px-3 md:pt-3">
        {isMobile ? <div className="flex justify-end">
          <button ref={closeRef} type="button" onClick={close} className="min-h-11 shrink-0 rounded-md px-2 text-xs text-fs-accent-text">{tr("返回行情")}</button>
        </div> : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {ready && symbol ? <div className="min-w-[7rem] flex-1">
            <button
              type="button"
              disabled={saving || !canAddCurrent || currentAdded}
              onClick={() => void addCurrent()}
              title={!currentAdded && canAddCurrent ? `${tr("☆ 添加当前标的")} · ${marketSymbolLabel(symbol)} (${destination})` : `${currentAdded ? tr("已在自选股") : tr("☆ 添加当前标的")} · ${marketSymbolLabel(symbol)}`}
              className="inline-flex min-h-9 max-w-full items-center rounded-md border border-fs-border bg-fs-elevated/50 px-2 text-left text-xs text-fs-accent-text hover:bg-fs-accent-soft disabled:text-fs-muted"
            >
              <span className="min-w-0 truncate font-semibold">{currentAdded ? tr("已在自选股") : tr("☆ 添加当前标的")} · {marketSymbolLabel(symbol)}</span>
            </button>
          </div> : null}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button type="button" disabled={!ready || saving} aria-expanded={managing} onClick={() => { setManaging((value) => !value); setTransferOpen(false); }} className="min-h-9 shrink-0 whitespace-nowrap rounded-md border border-fs-border px-2 text-xs text-fs-text hover:bg-fs-elevated disabled:opacity-50">{managing ? tr("完成") : tr("管理分组")}</button>
            <button type="button" disabled={!ready || saving} aria-expanded={transferOpen} onClick={() => { setTransferOpen((value) => !value); setManaging(false); }} className="min-h-9 shrink-0 whitespace-nowrap rounded-md border border-fs-border px-2 text-xs text-fs-text hover:bg-fs-elevated disabled:opacity-50">{tr("导入 / 导出")}</button>
          </div>
        </div>
        <nav ref={tabsRef} aria-label={tr("自选股分组")} className={`flex min-w-0 gap-1.5 pb-2 ${managing ? "max-h-32 flex-wrap overflow-y-auto" : "overflow-x-auto"}`}>
          {orderedIds.map((id) => <span key={id} data-watchlist-tab={id} className={`flex shrink-0 items-center rounded-lg text-xs ${activeGroup === id ? "bg-fs-accent-soft font-semibold text-fs-accent-text" : "bg-fs-elevated text-fs-muted"} ${draggingTab === id ? "opacity-50 ring-1 ring-fs-accent" : ""}`}>
            <button type="button" aria-pressed={activeGroup === id} disabled={!ready || saving} onClick={() => { setSelectedGroup(id); setRemovingStock(null); setMovingStock(null); }} onKeyDown={(event) => { if (event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); shiftTab(id, event.key === "ArrowLeft" ? -1 : 1); } }} title={tabNames.get(id)} className="flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 hover:text-fs-accent-text">
              <span className="max-w-28 truncate">{tabNames.get(id)}</span><span className="text-[10px] tabular-nums">{counts.get(id) ?? 0}</span>
            </button>
            {managing ? <button type="button" aria-label={tr("拖动 {v0} 分组排序", { v0: tabNames.get(id) })} disabled={!ready || saving} onPointerDown={(event) => startTabDrag(event, id)} onKeyDown={(event) => { if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); shiftTab(id, event.key === "ArrowLeft" ? -1 : 1); } }} title={tr("拖动排序；方向键前移或后移")} className="min-h-9 w-6 cursor-grab touch-none select-none text-fs-muted active:cursor-grabbing">⋮</button> : null}
          </span>)}
        </nav>
      </header>
      <div data-watchlist-scroll className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-2 py-2 md:px-3 md:py-3">
        {transferOpen ? <section aria-label={tr("导入 / 导出")} className="space-y-2 rounded-lg border border-fs-border bg-fs-elevated/50 p-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex min-h-9 cursor-pointer items-center rounded-md border border-fs-border bg-fs-bg px-2 text-fs-accent-text focus-within:ring-2 focus-within:ring-fs-accent">
              <input type="file" accept=".json,application/json" disabled={!ready || saving || readingFile} onChange={readBackup} className="sr-only" />
              {tr("选择 JSON 文件")}
            </label>
            <button type="button" disabled={!ready || saving} onClick={exportBackup} className="min-h-9 rounded-md border border-fs-border bg-fs-bg px-2 text-fs-accent-text disabled:opacity-50">{tr("导出 JSON")}</button>
          </div>
          <p className="leading-5 text-fs-muted">{tr("导入会合并同名分组，并保留已有标的和归属。")}</p>
          {fileError ? <p role="alert" className="text-fs-negative">{fileError}</p> : null}
          {currentPreview && ready ? <div className="space-y-1 border-t border-fs-border pt-2">
            <p>{tr("将新增 {stocks} 个标的、{groups} 个分组，跳过 {duplicates} 个已有标的。", { stocks: newStocks, groups: newGroups, duplicates: currentPreview.stocks.length - newStocks })}</p>
            <button type="button" disabled={saving || (!newStocks && !newGroups)} onClick={() => void confirmImport()} className="min-h-9 rounded-md bg-fs-accent-soft px-2 font-semibold text-fs-accent-text disabled:opacity-50">{tr("确认导入")}</button>
          </div> : null}
        </section> : null}
        {managing ? <section aria-label={tr("分组管理")} className="space-y-2 rounded-lg border border-fs-border bg-fs-elevated/50 p-2.5">
          <form onSubmit={async (event) => { event.preventDefault(); if (await changeGroup({ action: "createGroup", name: newGroupName })) setNewGroupName(""); }} className="flex items-center gap-1.5">
            <input aria-label={tr("新分组名称")} placeholder={tr("新分组名称")} maxLength={30} value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} disabled={!ready || saving} className="min-h-9 min-w-0 flex-1 rounded-md border border-fs-border bg-fs-bg px-2 text-xs" />
            <button disabled={!ready || saving || !newGroupName.trim()} className="min-h-9 shrink-0 rounded-md bg-fs-accent-soft px-2 text-xs font-semibold text-fs-accent-text disabled:opacity-50">{tr("新增")}</button>
          </form>
          <ul aria-label={tr("分组排序")} className="divide-y divide-fs-border">
            {orderedIds.map((id, index) => {
              const group = groups.find((item) => item.id === id);
              return <li key={id} className="py-1.5">
                <div className="flex items-center gap-1 text-xs">
                  <span className="min-w-0 flex-1 truncate font-medium" title={tabNames.get(id)}>{tabNames.get(id)}</span>
                  <button type="button" aria-label={tr("前移 {v0}", { v0: tabNames.get(id) })} disabled={!ready || saving || index === 0} onClick={() => shiftTab(id, -1)} className="min-h-8 px-1 text-fs-accent-text disabled:opacity-40">{tr("前移")}</button>
                  <button type="button" aria-label={tr("后移 {v0}", { v0: tabNames.get(id) })} disabled={!ready || saving || index === orderedIds.length - 1} onClick={() => shiftTab(id, 1)} className="min-h-8 px-1 text-fs-accent-text disabled:opacity-40">{tr("后移")}</button>
                </div>
                {group ? <GroupEditor key={group.name} group={group} disabled={!ready || saving} onChange={changeGroup} /> : null}
              </li>;
            })}
          </ul>
        </section> : null}
            {!ready ? <p className="text-sm text-fs-muted">{tr("加载自选股…")}</p> : !visibleStocks.length ? <p className="rounded-lg border border-dashed border-fs-border p-3 text-xs leading-5 text-fs-muted">{stocks.length ? tr("此分组暂无股票，可在股票卡片中调整分组。") : tr("在行情页顶部选择标的后，点击添加当前标的。")}</p> : <ul className="divide-y divide-fs-border overflow-hidden rounded-xl border border-fs-border bg-fs-bg">
              {visibleStocks.map((stock) => <li key={stock.symbol} data-watchlist-stock={stock.symbol} className={`flex flex-wrap items-center border-l-2 ${symbol === stock.symbol ? "border-l-fs-accent bg-fs-accent-soft" : "border-l-transparent hover:bg-fs-elevated/50"} ${stockSort.dragging === stock.symbol ? "opacity-50 ring-1 ring-inset ring-fs-accent" : ""}`}>
                <button type="button" aria-label={tr("拖动 {symbol} 排序", { symbol: stock.symbol })} title={tr("拖动排序；方向键上移或下移")} disabled={!ready || saving || visibleStocks.length < 2} onPointerDown={event => stockSort.start(event, stock.symbol)} onKeyDown={event => { if (["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); stockSort.shift(stock.symbol, event.key === "ArrowUp" ? -1 : 1); } }} className="min-h-11 w-6 shrink-0 cursor-grab touch-none select-none text-xs text-fs-muted active:cursor-grabbing disabled:opacity-30">⋮⋮</button>
                <button type="button" aria-label={tr("查看 {symbol} 行情", { symbol: stock.symbol })} aria-pressed={symbol === stock.symbol} onClick={() => { onSelect(stock.symbol, stock.name); if (isMobile) close(); }} className="min-h-12 min-w-0 flex-1 rounded px-1.5 py-1.5 text-left hover:text-fs-accent-text">
                  <span className="flex items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate text-[13px] font-semibold leading-5" title={tr("行情源代码：{symbol}", { symbol: stock.symbol })}>{marketSymbolLabel(stock.symbol)}</span>
                    <span className="shrink-0 text-xs font-medium tabular-nums text-fs-text" title={quotes[stock.symbol]?.time ? tr("行情时间：{v0} · {v1}", { v0: new Date(quotes[stock.symbol]!.time! * 1000).toLocaleString("zh-CN"), v1: quotes[stock.symbol]?.currency ?? "" }) : quotes[stock.symbol] ? tr("最新行情 · {v0}（供应商未提供时间）", { v0: quotes[stock.symbol]?.currency ?? "" }) : tr("行情暂不可用")}>
                      {quotes[stock.symbol]?.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) ?? "—"}
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[11px] leading-4 text-fs-muted" title={tr(stock.name)}>{tr(stock.name)}</span>
                    <span className={`shrink-0 text-[11px] tabular-nums ${(quotes[stock.symbol]?.changePercent ?? 0) > 0 ? "text-fs-positive" : (quotes[stock.symbol]?.changePercent ?? 0) < 0 ? "text-fs-negative" : "text-fs-muted"}`} aria-label={tr("{symbol} 当天涨跌幅", { symbol: stock.symbol })}>
                      {quotes[stock.symbol]?.changePercent != null ? `${quotes[stock.symbol]!.changePercent! > 0 ? "+" : ""}${quotes[stock.symbol]!.changePercent!.toFixed(2)}%` : "—"}
                    </span>
                  </span>
                </button>
                <button type="button" aria-label={tr("{symbol} 的自选操作", { symbol: stock.symbol })} aria-expanded={movingStock === stock.symbol || removingStock === stock.symbol} disabled={!ready || saving} onClick={() => { setRemovingStock(null); setMovingStock(movingStock === stock.symbol || removingStock === stock.symbol ? null : stock.symbol); }} className="mr-0.5 h-11 w-9 shrink-0 rounded-md text-base text-fs-muted hover:bg-fs-elevated hover:text-fs-text">⋯</button>
                {movingStock === stock.symbol ? <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-fs-border p-2" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setMovingStock(null); } }}>
                  <select aria-label={tr("{symbol} 所属分组", { symbol: stock.symbol })} disabled={!ready || saving} value={stock.groupId ?? ""} onChange={async (event) => { if (await changeGroup({ action: "moveStock", symbol: stock.symbol, groupId: event.target.value || null })) setMovingStock(null); }} className="min-h-9 min-w-0 flex-1 rounded-md border border-fs-border bg-fs-bg px-2 text-xs"><option value="">{tr("未分组")}</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
                  <button type="button" disabled={!ready || saving} onClick={() => { setMovingStock(null); setRemovingStock(stock.symbol); }} className="min-h-9 shrink-0 rounded-md px-1.5 text-xs text-fs-negative hover:bg-fs-elevated">{tr("移除自选")}</button>
                </div> : null}
                {removingStock === stock.symbol ? <div role="group" aria-label={tr("确认移除 {symbol}", { symbol: stock.symbol })} className="w-full border-t border-fs-border px-2 py-1.5 text-xs" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setRemovingStock(null); } }}>
                  <p>{tr("确认从自选股移除")} {marketSymbolLabel(stock.symbol)}?</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!ready || saving} onClick={async () => { setNotice(""); if (await change(stock, true)) { setRemovingStock(null); setNotice(tr("已移除 {symbol}", { symbol: marketSymbolLabel(stock.symbol) })); } }} className="min-h-9 rounded-md px-1.5 text-fs-negative hover:bg-fs-elevated">{tr("确认移除")}</button>
                    <button type="button" disabled={saving} onClick={() => setRemovingStock(null)} className="min-h-9 rounded-md px-1.5 text-fs-muted hover:bg-fs-elevated">{tr("取消")}</button>
                  </div>
                </div> : null}
              </li>)}
            </ul>}
          </div>
          <div role="status" className={notice ? "shrink-0 border-t border-fs-border px-3 py-2 text-xs text-fs-accent-text" : "sr-only"}>{notice}</div>
          {storageError ? <div role="status" className="shrink-0 border-t border-fs-border px-3 py-2 text-xs text-fs-negative">{tr(storageError)}<button type="button" disabled={saving} onClick={() => void reload()} className="ml-2 underline">{tr("重新加载")}</button></div> : null}
    </aside>
  );

  return (
    <MarketDrawingOwnerContext.Provider value={{ ready, userId, symbols: stocks.map(stock => stock.symbol) }}>
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
      <div className="relative z-30 shrink-0 border-b border-fs-border bg-white px-1 pb-2 lg:px-2">{toolbar}</div>
      <div className="flex min-h-0 min-w-0 flex-1 items-stretch overflow-hidden">
        {panelOpen ? panel : null}
        {!isMobile && !open ? <button ref={toggleRef} type="button" onClick={() => setOpen(true)} className="group relative flex w-3 shrink-0 items-stretch border-r border-fs-border bg-fs-elevated/90 transition hover:bg-fs-accent-soft/40" title={tr("展开自选股")} aria-label={tr("展开自选股")} aria-expanded={false} aria-controls="markets-watchlist-panel"><span className="mx-auto block h-full w-px bg-fs-border transition-colors group-hover:bg-fs-accent" /><span className={HANDLE_CLASS}><WatchlistChevron collapsed /></span></button> : null}
        {!isMobile && open ? <div className="group relative flex w-3 shrink-0 items-stretch border-x border-fs-border bg-fs-elevated/90">
          <div role="separator" tabIndex={0} aria-label={tr("调整自选股宽度")} aria-orientation="vertical" aria-valuemin={200} aria-valuemax={520} aria-valuenow={sidebarWidth} title={tr("拖拽调节自选股宽度")} onMouseDown={startResize} onKeyDown={(event) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) { event.preventDefault(); setSidebarWidth((width) => event.key === "Home" ? 200 : event.key === "End" ? 520 : Math.min(520, Math.max(200, width + (event.key === "ArrowRight" ? 20 : -20)))); } }} className="absolute inset-0 cursor-col-resize hover:bg-fs-accent-soft/60"><span className="mx-auto block h-full w-px bg-fs-border transition-colors group-hover:bg-fs-accent" /></div>
          <button ref={closeRef} type="button" onClick={close} onKeyDown={(event) => { if (event.key === "Escape") close(); }} onMouseDown={(event) => event.stopPropagation()} className={HANDLE_CLASS} title={tr("折叠自选股")} aria-label={tr("折叠自选股")} aria-expanded={true} aria-controls="markets-watchlist-panel"><WatchlistChevron collapsed={false} /></button>
        </div> : null}
        <div className={`min-h-0 min-w-0 flex-1 flex-col ${isMobile && (panelOpen || detailsOpen) ? "hidden" : "flex"}`}>{children}</div>
        {!isMobile && hasRightPanel ? <div className="group relative flex w-3 shrink-0 items-stretch border-x border-fs-border bg-fs-elevated/90">
          {rightOpen ? <div role="separator" tabIndex={0} aria-label={tr("调整事件详情宽度")} aria-orientation="vertical"
            aria-valuemin={200} aria-valuemax={520} aria-valuenow={rightWidth} title={tr("拖拽调节事件详情宽度")}
            onMouseDown={event => startResize(event, "right")}
            onKeyDown={event => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
              event.preventDefault(); setRightWidth(width => event.key === "Home" ? 200 : event.key === "End" ? 520 : Math.min(520, Math.max(200, width + (event.key === "ArrowLeft" ? 20 : -20))));
            } }} className="absolute inset-0 cursor-col-resize hover:bg-fs-accent-soft/60"><span className="mx-auto block h-full w-px bg-fs-border" /></div> : null}
          <button type="button" onClick={() => setRightOpen(value => !value)} onMouseDown={event => event.stopPropagation()}
            className={HANDLE_CLASS} title={rightOpen ? tr("折叠事件详情") : tr("展开事件详情")}
            aria-label={rightOpen ? tr("折叠事件详情") : tr("展开事件详情")} aria-expanded={rightOpen} aria-controls="markets-event-detail-panel">
            <WatchlistChevron collapsed={rightOpen} />
          </button>
        </div> : null}
        {detailsOpen ? <div className="flex min-h-0 min-w-0 shrink-0 flex-col overflow-hidden bg-white"
          style={isMobile ? { flex: "1 1 auto", width: "100%" } : { width: rightWidth, maxWidth: 520 }}>
          {isMobile ? <div className="flex shrink-0 justify-end px-3"><button type="button" onClick={() => setMobileTab("chart")} className="min-h-11 rounded px-2 text-xs text-fs-accent-text">{tr("返回行情")}</button></div> : null}
          {rightPanel}
        </div> : null}
      </div>
      {isMobile ? <nav aria-label={tr("行情功能模块")} className="flex shrink-0 border-t border-fs-border bg-white/95">
        <button ref={toggleRef} type="button" onClick={() => setMobileTab("watchlist")} aria-label={tr("自选股")} aria-current={panelOpen ? "page" : undefined} className={`flex h-8 flex-1 items-center justify-center ${panelOpen ? "font-semibold text-fs-accent-text" : "text-fs-muted"}`}><span className="text-base leading-none" aria-hidden="true">☆</span></button>
        <button type="button" onClick={() => setMobileTab("chart")} aria-current={mobileTab === "chart" ? "page" : undefined} className={`flex h-8 flex-1 items-center justify-center gap-1.5 text-[11px] ${mobileTab === "chart" ? "font-semibold text-fs-accent-text" : "text-fs-muted"}`}><svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M4 4v16h16M7 15l4-5 4 3 5-7" /></svg><span>{tr("行情")}</span></button>
        {hasRightPanel ? <button type="button" onClick={() => setMobileTab("details")} aria-current={detailsOpen ? "page" : undefined}
          className={`flex h-8 flex-1 items-center justify-center text-[11px] ${detailsOpen ? "font-semibold text-fs-accent-text" : "text-fs-muted"}`}>{tr("事件详情")}</button> : null}
      </nav> : null}
    </div>
    </MarketDrawingOwnerContext.Provider>
  );
}
