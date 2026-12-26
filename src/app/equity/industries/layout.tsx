import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function EquityIndustriesLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["industryValuation"]}>
      {children}
    </SegmentTextProvider>
  );
}
