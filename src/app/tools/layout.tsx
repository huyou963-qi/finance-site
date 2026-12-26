import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function ToolsLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["content", "macro", "markets"]}>
      {children}
    </SegmentTextProvider>
  );
}
