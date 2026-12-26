import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function MarketsLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["markets", "macro", "data"]}>
      {children}
    </SegmentTextProvider>
  );
}
