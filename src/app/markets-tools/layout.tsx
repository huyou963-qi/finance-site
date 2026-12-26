import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function MarketsToolsLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["content", "macro", "markets"]}>
      {children}
    </SegmentTextProvider>
  );
}
