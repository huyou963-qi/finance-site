"use client";

import { useState } from "react";

export function CopyButton({ value, label, copied, failed }: {
  value: string;
  label: string;
  copied: string;
  failed: string;
}) {
  const [feedback, setFeedback] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(copied);
    } catch {
      setFeedback(failed);
    }
  }

  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <button type="button" onClick={copy} className="min-h-11 rounded-md border border-fs-border bg-fs-bg px-3 text-sm font-medium hover:border-fs-accent focus-visible:outline-2 focus-visible:outline-fs-accent">
      {label}
    </button>
    <span role="status" className="text-sm text-fs-muted">{feedback}</span>
  </div>;
}
