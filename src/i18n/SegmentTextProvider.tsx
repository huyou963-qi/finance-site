import type { ReactNode } from "react";
import { getSegmentTextDict } from "@/i18n/serverText";
import { TextProvider } from "@/i18n/TextProvider";
import type { EnglishTextNamespace } from "@/i18n/text/en";

export async function SegmentTextProvider({
  namespaces,
  children,
}: {
  namespaces: readonly EnglishTextNamespace[];
  children: ReactNode;
}) {
  const dict = await getSegmentTextDict(namespaces);
  if (!dict) return <>{children}</>;
  return <TextProvider dict={dict}>{children}</TextProvider>;
}
