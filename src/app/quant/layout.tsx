import { QuantSidebarNav } from "@/components/quant/QuantSidebarNav";
import { SegmentTextProvider } from "@/i18n/SegmentTextProvider";

/** 量化平台：桌面端左栏分页，手机端内容上方横向分页，占满 main 剩余高度 */
export default function QuantLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <SegmentTextProvider namespaces={["equity", "macro", "research"]}>
      <div className="-mt-1 -mb-3 flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-44 shrink-0 flex-col border-r border-fs-border bg-fs-elevated/40 max-md:hidden lg:w-48">
          <QuantSidebarNav />
        </aside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="shrink-0 md:hidden">
            <QuantSidebarNav mobile />
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</div>
        </div>
      </div>
    </SegmentTextProvider>
  );
}
