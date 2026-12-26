"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { reportClientError } from "@/lib/errorReports/clientReport";
import {
  forceReloadStaleAssets,
  isStaleClientAssetError,
  reloadStaleAssetOnce,
} from "@/lib/errorReports/chunkReload";

export function SegmentLoadingSkeleton() {
  const tc = useTranslations("common");
  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-4 py-6 lg:px-6"
    >
      <div className="flex items-center gap-3">
        <div className="h-6 w-40 animate-pulse rounded bg-fs-elevated" />
        <div className="h-5 w-24 animate-pulse rounded bg-fs-elevated/80" />
        <span className="sr-only">{tc("loading")}</span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="h-28 animate-pulse rounded-xl border border-fs-border bg-fs-elevated/50" />
        <div className="h-28 animate-pulse rounded-xl border border-fs-border bg-fs-elevated/50" />
        <div className="h-28 animate-pulse rounded-xl border border-fs-border bg-fs-elevated/50" />
      </div>
      <div className="min-h-[320px] flex-1 animate-pulse rounded-xl border border-fs-border bg-fs-elevated/40" />
    </div>
  );
}

export function SegmentErrorBoundary({
  segment,
  error,
  reset,
}: {
  segment: string;
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("errors");
  const tc = useTranslations("common");
  const stale = isStaleClientAssetError(error);
  const [recovering, setRecovering] = useState(stale);

  useEffect(() => {
    if (stale && reloadStaleAssetOnce(error)) {
      setRecovering(true);
      return;
    }
    setRecovering(false);
    void reportClientError({
      source: "auto_crash",
      message: error.message || t("renderError"),
      stack: error.stack,
      digest: error.digest,
      metadata: { name: error.name, segment },
    });
  }, [error, stale, segment, t]);

  if (stale) {
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-16 text-fs-text">
        <h1 className="text-xl font-semibold">
          {recovering ? t("updatingTitle") : t("loadFailedTitle")}
        </h1>
        <p className="text-sm text-fs-muted">
          {recovering ? t("updatingBody") : t("loadFailedBody")}
        </p>
        {recovering ? null : (
          <button
            type="button"
            onClick={() => forceReloadStaleAssets(error)}
            className="self-start rounded bg-fs-accent px-3 py-1.5 text-sm text-white hover:opacity-90"
          >
            {t("refresh")}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 px-4 py-16 text-fs-text">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p className="text-sm text-fs-muted">{t("body")}</p>
      <p className="break-all rounded border border-fs-border bg-fs-elevated px-3 py-2 font-mono text-xs text-fs-muted">
        {error.message || t("unknown")}
        {error.digest ? ` | digest ${error.digest}` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded bg-fs-accent px-3 py-1.5 text-sm text-white hover:opacity-90"
        >
          {tc("retry")}
        </button>
        <Link
          href="/"
          className="rounded border border-fs-border px-3 py-1.5 text-sm hover:bg-fs-elevated"
        >
          {tc("backHome")}
        </Link>
      </div>
    </div>
  );
}
