"use client";

import { SegmentErrorBoundary } from "@/components/RouteSegmentFallback";

export default function EquityError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <SegmentErrorBoundary segment="equity" error={error} reset={reset} />;
}
