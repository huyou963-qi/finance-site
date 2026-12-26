import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function EquityLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["equity", "macro", "markets", "research"]}>
      {children}
    </SegmentTextProvider>
  );
}
