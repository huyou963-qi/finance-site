"use client";

import { useTr } from "@/i18n/TextProvider";

/** 收起侧栏的竖排标签：中文逐字竖排，英文用竖排文字 */
export function VerticalTabLabel({ text }: { text: string }) {
  const tr = useTr();
  const shown = tr(text);
  if (shown === text) {
    return (
      <>
        {Array.from(text).map((char, i) => (
          <span key={i}>{char}</span>
        ))}
      </>
    );
  }
  return <span className="[writing-mode:vertical-rl]">{shown}</span>;
}
