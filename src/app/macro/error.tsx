"use client";

import { SegmentErrorBoundary } from "@/components/RouteSegmentFallback";

export default function MacroError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <SegmentErrorBoundary segment="macro" error={error} reset={reset} />;
}
