import { Link } from "@/i18n/navigation";
import { PUBLIC_RESEARCH_CHART_PATH } from "@/lib/research/preview";
import { getTranslations } from "next-intl/server";
import { PreviewUsage } from "@/components/research/PreviewUsage";
import { ArticleMarkdown } from "./ArticleMarkdown";
import { ArticleComments } from "./ArticleComments";
import type { getArticleById } from "@/lib/articles/articleStore";
import { absoluteUrl } from "@/lib/seo/siteUrl";
import { getServerTr } from "@/i18n/serverText";
import { identityTr, type Tr } from "@/i18n/text";

function dateTime(value: string | null, tr: Tr = identityTr): string {
  if (!value) return tr("未标注");
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type Article = NonNullable<Awaited<ReturnType<typeof getArticleById>>>;
export async function ArticleDocument({ article, preview = false, publicSample = false, researchReader = false }: { article: Article; preview?: boolean; publicSample?: boolean; researchReader?: boolean }) {
  const tr = await getServerTr();
  const previewText = await getTranslations("researchPreview");
  const slug = article.slug;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.summary,
    articleSection: article.category,
    datePublished: article.publishedAt,
    dateModified: article.updatedAt,
    author: { "@type": "Person", name: article.author },
    publisher: { "@type": "Organization", name: "GekkoTech" },
    mainEntityOfPage: absoluteUrl(`/articles/${slug}`),
  };
  return (
    <div className="min-h-full bg-fs-bg px-4 py-8 sm:px-6 lg:px-10">
      {!preview && <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />}
      <article className="mx-auto max-w-4xl">
        {(publicSample || researchReader) && <PreviewUsage kind="article" />}
        {preview && <p className="mb-4 rounded border border-fs-border p-3 text-sm">{tr("草稿预览 · 仅管理员可见 ·")} <Link href={`/articles/editor?id=${article.id}`}>{tr("返回编辑器")}</Link></p>}
        <Link href="/articles" className="text-sm text-fs-accent-text hover:underline">{tr("← 返回专题文章")}</Link>
        <header className="mt-6 border-b border-fs-border pb-7">
          <div className="flex flex-wrap items-center gap-2 text-xs text-fs-muted">
            <span className="rounded-full bg-fs-accent-soft px-2.5 py-1 text-fs-accent-text">
              {article.category}
            </span>
            <span>{tr("作者")} {article.author}</span>
            <span>{tr("· 发布于")} {dateTime(article.publishedAt, tr)}</span>
          </div>
          <h1 className="mt-4 text-3xl font-semibold leading-tight tracking-tight text-fs-text sm:text-4xl">
            {tr(article.title)}
          </h1>
          <p className="mt-4 text-base leading-7 text-fs-secondary">{article.summary}</p>
          <div className="mt-4 rounded-lg border border-fs-border bg-fs-elevated px-3 py-2 text-xs text-fs-muted">{tr("数据与事实截止：")}{dateTime(article.dataCutoff, tr)}{tr("。交互图表分别标注实时引用或历史快照；正文分析不会随图表更新自动修改。")}</div>
        </header>

        {publicSample && <Link href={PUBLIC_RESEARCH_CHART_PATH} className="mt-5 inline-block text-sm text-fs-accent-text underline">{previewText("openOilChart")}</Link>}
        <div className="py-7">
          <ArticleMarkdown content={article.bodyMarkdown} />
        </div>

        <footer className="border-t border-fs-border py-7">
          <h2 className="text-sm font-semibold text-fs-text">{tr("数据与资料来源")}</h2>
          <ol className="mt-3 space-y-2 text-sm text-fs-secondary">
            {article.sourceManifest.map((source, index) => (
              <li key={`${source.url}-${index}`}>
                <span className="mr-2 text-fs-muted">[{index + 1}]</span>
                <a href={source.url} className="text-fs-accent-text hover:underline">
                  {tr(source.label)}
                </a>
                <span className="ml-2 text-xs text-fs-muted">
                  {source.kind === "internal" ? tr("站内数据") : tr("外部来源")}
                  {source.observedAt ? tr(" · 获取 {v0}", { v0: dateTime(source.observedAt, tr) }) : ""}
                </span>
                {source.note ? <p className="ml-7 mt-1 text-xs text-fs-muted">{source.note}</p> : null}
              </li>
            ))}
          </ol>
          <p className="mt-6 text-xs leading-5 text-fs-muted">{tr("本文为研究信息，不构成投资建议。外部资料的事实与授权责任由原始发布方承担。")}</p>
        </footer>
      </article>
      {!preview && <ArticleComments articleId={article.id} />}
    </div>
  );
}
