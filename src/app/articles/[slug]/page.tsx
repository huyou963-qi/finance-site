import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArticleDocument } from "@/components/articles/ArticleDocument";
import { checkFeatureAccess } from "@/lib/access/featureAccess";
import { checkFeatureGateAvailability } from "@/lib/access/featureGateAvailability";
import { PUBLIC_ARTICLE_SAMPLE } from "@/lib/research/preview";
import { ReadFullResearch } from "@/components/research/ReadFullResearch";
import { PreviewUsage } from "@/components/research/PreviewUsage";
import { Link } from "@/i18n/navigation";
import { getTranslations } from "next-intl/server";
import { FeatureLocked } from "@/components/access/FeatureLocked";
import { FeatureAccessUnavailable } from "@/components/access/FeatureAccessUnavailable";
import { resolveArticleCover } from "@/lib/articles/articleSchema";
import { getPublishedArticleBySlug } from "@/lib/articles/articleStore";
import { getRequestLocale } from "@/i18n/server";
import { localizeHref } from "@/i18n/locales";
import { localeAlternates } from "@/lib/seo/localeAlternates";
import { absoluteUrl, DEFAULT_OG_IMAGE } from "@/lib/seo/siteUrl";
import { getServerTr } from "@/i18n/serverText";

export const dynamic = "force-dynamic";

type PageProps = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const tr = await getServerTr();
  const { locale } = await getRequestLocale();
  const article = await getPublishedArticleBySlug((await params).slug);
  if (!article) {
    return { title: tr("文章不存在 — GekkoTech") };
  }

  const path = `/articles/${article.slug}`;
  const url = absoluteUrl(localizeHref(path, locale));
  const cover = resolveArticleCover(article.coverImageUrl, article.bodyMarkdown);
  const image = cover?.startsWith("/") ? absoluteUrl(cover) : cover;
  // 全文一张图都没有时退回站点默认分享图，保证每篇文章都有卡片配图。
  const images = [image ?? DEFAULT_OG_IMAGE.path];

  return {
    title: `${(article.seoTitle || article.title)} — GekkoTech`,
    description: (article.seoDescription || article.summary),
    alternates: await localeAlternates(path),
    // Next 的 metadata 合并是浅层的：这里的 openGraph/twitter 会整体覆盖根布局的同名对象，
    // 站点级字段必须重复一遍，否则文章页会丢掉 site_name / locale / twitter:site。
    openGraph: {
      title: (article.seoTitle || article.title),
      description: (article.seoDescription || article.summary),
      siteName: "GekkoTech",
      locale: locale === "en" ? "en_US" : "zh_CN",
      type: "article",
      url,
      images,
      publishedTime: article.publishedAt ?? undefined,
      authors: [article.author],
    },
    twitter: {
      card: "summary_large_image",
      site: "@GekkoQ30180",
      title: (article.seoTitle || article.title),
      description: (article.seoDescription || article.summary),
      images,
    },
  };
}

export default async function ArticleDetailPage({ params }: PageProps) {
  const gate = await checkFeatureGateAvailability("articles", checkFeatureAccess);
  if (!gate) return <FeatureAccessUnavailable />;
  if (!gate.released && gate.state !== "allowed") return <FeatureLocked featureId="articles" state={gate.state} viewer={gate.viewer} />;
  const article = await getPublishedArticleBySlug((await params).slug);
  if (!article) notFound();
  if (article.slug === PUBLIC_ARTICLE_SAMPLE || gate.viewer.hasProAccess || gate.viewer.role === "admin" || !gate.released) {
    return <ArticleDocument article={article} publicSample={article.slug === PUBLIC_ARTICLE_SAMPLE} researchReader={gate.released} />;
  }
  const previewText = await getTranslations("researchPreview");
  const cover = resolveArticleCover(article.coverImageUrl, article.bodyMarkdown);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-10">
      <article className="mx-auto max-w-4xl">
        <PreviewUsage kind="article" />
        <Link href="/articles" className="text-sm text-fs-accent-text underline">{previewText("articleArchive")}</Link>
        <p className="mt-4 text-sm text-fs-muted">{article.category} · {article.publishedAt?.slice(0, 10)}</p>
        <h1 className="mt-2 text-2xl font-semibold leading-tight sm:text-4xl">{article.title}</h1>
        <p className="mt-4 text-base leading-7 text-fs-secondary">{article.summary}</p>
        {cover && (
          // eslint-disable-next-line @next/next/no-img-element -- existing published article asset
          <img src={cover} alt={previewText("articleImage")} className="mt-5 max-h-[480px] w-full rounded-lg object-contain" />
        )}
        <ReadFullResearch path={`/articles/${article.slug}`} guest={gate.viewer.role === null} kind="article" />
      </article>
    </div>
  );
}
