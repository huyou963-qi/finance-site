import type { ReactNode } from "react";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

export default function EquityInstitutionsLayout({ children }: { children: ReactNode }) {
  return (
    <SegmentTextProvider namespaces={["institutions"]}>
      {children}
    </SegmentTextProvider>
  );
}
