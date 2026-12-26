import { cache } from "react";
import { getRequestLocale } from "@/i18n/server";
import { makeTr, type TextDict, type Tr } from "@/i18n/text";
import {
  loadEnglishText,
  loadEnglishTextNamespaces,
  type EnglishTextNamespace,
} from "@/i18n/text/en";

/** 服务端全量功能页字典（中文站为 null；仅在服务端使用，勿整份传给 RootLayout 客户端） */
export const getTextDict = cache(async (): Promise<TextDict | null> => {
  const { locale } = await getRequestLocale();
  return locale === "en" ? loadEnglishText() : null;
});

/** 按路由 Segment 按需加载英文子字典（中文站为 null） */
export async function getSegmentTextDict(
  namespaces: readonly EnglishTextNamespace[],
): Promise<TextDict | null> {
  const { locale } = await getRequestLocale();
  return locale === "en" ? loadEnglishTextNamespaces(namespaces) : null;
}

/** 服务端组件用：`const tr = await getServerTr()` */
export async function getServerTr(): Promise<Tr> {
  return makeTr(await getTextDict());
}
