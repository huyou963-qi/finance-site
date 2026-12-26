import type { ReactNode } from "react";
import "katex/dist/katex.min.css";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function ArticlesLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["content", "macro", "markets"]}>
      {children}
    </SegmentTextProvider>
  );
}
