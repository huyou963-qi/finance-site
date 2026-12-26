import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function WeeklyLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["content", "research"]}>
      {children}
    </SegmentTextProvider>
  );
}
