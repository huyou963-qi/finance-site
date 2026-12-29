"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { contextDateFromTimeLabel } from "@/lib/data/marketEvents";
import {
  getOrCreateMacroSyncTabId,
  MACRO_PAGE_SYNC_CHANNEL,
  type MacroSyncMessage,
} from "@/lib/macroPageSyncChannel";
import {
  PAGE_SYNC_CHANNEL,
  periodEndIsoFromTimeLabel,
  type PageSyncMessage,
} from "@/lib/pageSyncChannel";

export function useMacroPageSync() {
  const [pageSyncEnabled, setPageSyncEnabled] = useState(false);
  const [remoteCrosshairTimeLabel, setRemoteCrosshairTimeLabel] = useState<string | null>(null);
  const [remoteCrosshairVersion, setRemoteCrosshairVersion] = useState(0);
  const [remoteVisibleRange, setRemoteVisibleRange] = useState<{
    startPct: number | null;
    endPct: number | null;
    fromLabel: string | null;
    toLabel: string | null;
  } | null>(null);
  const [remoteVisibleRangeVersion, setRemoteVisibleRangeVersion] = useState(0);

  const tabId = useMemo(() => getOrCreateMacroSyncTabId(), []);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  /** 跨页面桥接通道（宏观↔行情），以归一化日期为货币 */
  const pageChannelRef = useRef<BroadcastChannel | null>(null);
  const pageSyncEnabledRef = useRef(false);

  useEffect(() => {
    pageSyncEnabledRef.current = pageSyncEnabled;
  }, [pageSyncEnabled]);

  useEffect(() => {
    syncChannelRef.current = new BroadcastChannel(MACRO_PAGE_SYNC_CHANNEL);
    return () => {
      syncChannelRef.current?.close();
      syncChannelRef.current = null;
    };
  }, []);

  useEffect(() => {
    pageChannelRef.current = new BroadcastChannel(PAGE_SYNC_CHANNEL);
    return () => {
      pageChannelRef.current?.close();
      pageChannelRef.current = null;
    };
  }, []);

  // 跨页桥接：仅处理来自「非宏观页」（行情页）的消息。收到的 YYYY-MM-DD 直接作为
  // 时间戳交给 indexForTimeLabel，向下取整到所在类目（月初/季初/年初）。
  useEffect(() => {
    const ch = pageChannelRef.current;
    if (!ch) return;
    const onMsg = (ev: MessageEvent<PageSyncMessage>) => {
      const msg = ev.data;
      if (!msg || msg.v !== 1) return;
      if (msg.tabId === tabId || msg.kind === "macro") return;
      if (!pageSyncEnabledRef.current) return;
      if (msg.type === "crosshair") {
        setRemoteCrosshairTimeLabel(msg.isoDate);
        setRemoteCrosshairVersion((v) => v + 1);
      }
      if (msg.type === "visible-range") {
        setRemoteVisibleRange({
          startPct: null,
          endPct: null,
          fromLabel: msg.fromIso,
          toLabel: msg.toIso,
        });
        setRemoteVisibleRangeVersion((v) => v + 1);
      }
    };
    ch.addEventListener("message", onMsg);
    return () => ch.removeEventListener("message", onMsg);
  }, [tabId]);

  useEffect(() => {
    const ch = syncChannelRef.current;
    if (!ch) return;
    const onMsg = (ev: MessageEvent<MacroSyncMessage>) => {
      const msg = ev.data;
      if (!msg || msg.v !== 1) return;
      if (msg.tabId === tabId) return;
      if (!pageSyncEnabledRef.current) return;
      if (msg.type === "crosshair") {
        setRemoteCrosshairTimeLabel(msg.timeLabel);
        setRemoteCrosshairVersion((v) => v + 1);
      }
      if (msg.type === "visible-range") {
        setRemoteVisibleRange({
          startPct: msg.startPct,
          endPct: msg.endPct,
          fromLabel: msg.fromLabel,
          toLabel: msg.toLabel,
        });
        setRemoteVisibleRangeVersion((v) => v + 1);
      }
    };
    ch.addEventListener("message", onMsg);
    return () => ch.removeEventListener("message", onMsg);
  }, [tabId]);

  const onLocalCrosshairTimeLabel = useCallback(
    (timeLabel: string | null) => {
      if (!pageSyncEnabledRef.current) return;
      const ch = syncChannelRef.current;
      if (ch) {
        const msg: MacroSyncMessage = {
          v: 1,
          type: "crosshair",
          tabId,
          timeLabel,
        };
        ch.postMessage(msg);
      }
      // 跨页：把类目标签折算成归一化日期广播给行情页
      const page = pageChannelRef.current;
      if (page) {
        const pageMsg: PageSyncMessage = {
          v: 1,
          type: "crosshair",
          tabId,
          kind: "macro",
          isoDate: contextDateFromTimeLabel(timeLabel),
        };
        page.postMessage(pageMsg);
      }
    },
    [tabId],
  );

  const onLocalVisibleRange = useCallback(
    (payload: {
      startPct: number;
      endPct: number;
      fromLabel: string | null;
      toLabel: string | null;
    }) => {
      if (!pageSyncEnabledRef.current) return;
      const ch = syncChannelRef.current;
      if (ch) {
        const msg: MacroSyncMessage = {
          v: 1,
          type: "visible-range",
          tabId,
          startPct: payload.startPct,
          endPct: payload.endPct,
          fromLabel: payload.fromLabel,
          toLabel: payload.toLabel,
        };
        ch.postMessage(msg);
      }
      // 跨页：把首尾类目标签折算成归一化日期区间广播给行情页（终点取周期末日，避免同月/同季时起止同日）
      const page = pageChannelRef.current;
      if (page) {
        const pageMsg: PageSyncMessage = {
          v: 1,
          type: "visible-range",
          tabId,
          kind: "macro",
          fromIso: contextDateFromTimeLabel(payload.fromLabel),
          toIso:
            periodEndIsoFromTimeLabel(payload.toLabel) ??
            contextDateFromTimeLabel(payload.toLabel),
        };
        page.postMessage(pageMsg);
      }
    },
    [tabId],
  );

  return {
    pageSyncEnabled,
    setPageSyncEnabled,
    remoteCrosshairTimeLabel,
    remoteCrosshairVersion,
    remoteVisibleRange,
    remoteVisibleRangeVersion,
    tabId,
    onLocalCrosshairTimeLabel,
    onLocalVisibleRange,
  };
}
