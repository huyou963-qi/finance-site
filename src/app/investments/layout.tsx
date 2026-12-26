import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function InvestmentsLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["equity", "markets", "content"]}>
      {children}
    </SegmentTextProvider>
  );
}
