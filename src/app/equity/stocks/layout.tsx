import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function EquityStocksLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["institutions", "industryValuation"]}>
      {children}
    </SegmentTextProvider>
  );
}
