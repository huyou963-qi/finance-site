import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function MacroLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["macro", "data", "research"]}>
      {children}
    </SegmentTextProvider>
  );
}
