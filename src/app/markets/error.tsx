"use client";

import { SegmentErrorBoundary } from "@/components/RouteSegmentFallback";

export default function MarketsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <SegmentErrorBoundary segment="markets" error={error} reset={reset} />;
}
