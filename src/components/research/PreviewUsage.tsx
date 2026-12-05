"use client";

import { useEffect } from "react";

export type ResearchEvent = "preview_view" | "trial_click" | "registered" | "full_report_read" | "chart_saved" | "activated_within_24h";

export function trackResearch(event: ResearchEvent, kind: string) {
  try {
    const analytics = window as Window & { _hmt?: unknown[][] };
    (analytics._hmt ??= [["_setAutoPageview", false]]).push(["_trackEvent", "research_preview", event, kind]);
  } catch { /* analytics must not block reading */ }

  try {
    const key = "gekkotech.research-signup";
    if (event === "registered") {
      localStorage.setItem(key, JSON.stringify({ at: Date.now(), kind }));
    } else if (event === "full_report_read" || event === "chart_saved") {
      const stored = localStorage.getItem(key);
      if (!stored) return;
      const cohort = JSON.parse(stored) as { at: number; kind: string };
      localStorage.removeItem(key);
      if (Date.now() - cohort.at <= 24 * 60 * 60 * 1000) {
        trackResearch("activated_within_24h", cohort.kind);
      }
    }
  } catch { /* preview remains available when browser storage is disabled */ }
}

export function PreviewUsage({ kind, full = false }: { kind: string; full?: boolean }) {
  useEffect(() => {
    const current = new URL(window.location.href);
    if (current.searchParams.get("wechat") === "registered") {
      current.searchParams.delete("wechat");
      window.history.replaceState(window.history.state, "", current);
      trackResearch("registered", kind);
    }
    if (full) {
      const marker = document.querySelector("[data-research-read-end]");
      if (!marker) return;
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          trackResearch("full_report_read", kind);
          observer.disconnect();
        }
      }, { threshold: 1 });
      observer.observe(marker);
      return () => observer.disconnect();
    }
    trackResearch("preview_view", kind);
    const click = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a[data-research-trial]")) trackResearch("trial_click", kind);
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [kind, full]);
  return null;
}
