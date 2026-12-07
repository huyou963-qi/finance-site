import { getLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { pluginPageCopy, sectionPaths, supportEmail } from "./content";

type Props = { params: Promise<{ section?: string[] }> };

async function getPage({ params }: Props) {
  const [locale, { section = [] }] = await Promise.all([getLocale(), params]);
  const selected = section.length === 0
    ? "overview"
    : sectionPaths.find((name) => name !== "overview" && section.length === 1 && name === section[0]);
  if (!selected) notFound();
  const copy = pluginPageCopy[locale === "en" ? "en" : "zh"];
  return { copy, selected, content: copy.sections[selected] };
}

export async function generateMetadata(props: Props) {
  const { content } = await getPage(props);
  return { title: content.title, description: content.paragraphs[0] };
}

export default async function GekkoTechProPage(props: Props) {
  const { copy, selected, content } = await getPage(props);
  return (
    <section className="mx-auto w-full max-w-3xl space-y-7 px-4 py-8 sm:px-6 sm:py-12" aria-labelledby="gekkotech-pro-title">
      <nav aria-label={copy.navigation} className="flex flex-wrap gap-x-5 gap-y-2 border-b border-fs-border pb-4 text-sm">
        {sectionPaths.map((path) => (
          <Link
            key={path}
            href={path === "overview" ? "/gekkotech-pro" : `/gekkotech-pro/${path}`}
            aria-current={path === selected ? "page" : undefined}
            className={path === selected ? "font-semibold text-fs-text" : "text-fs-accent-text underline"}
          >
            {copy.labels[path]}
          </Link>
        ))}
      </nav>
      <h1 id="gekkotech-pro-title" className="text-2xl font-semibold sm:text-3xl">{content.title}</h1>
      <div className="space-y-4 break-words leading-relaxed text-fs-secondary">
        {content.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        {selected !== "overview" && <p>{copy.emailLabel}{" "}<a className="text-fs-accent-text underline" href={`mailto:${supportEmail}`}>{supportEmail}</a></p>}
      </div>
    </section>
  );
}
