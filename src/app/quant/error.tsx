"use client";

import { SegmentErrorBoundary } from "@/components/RouteSegmentFallback";

export default function QuantError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <SegmentErrorBoundary segment="quant" error={error} reset={reset} />;
}
