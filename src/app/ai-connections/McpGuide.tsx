import Image from "next/image";
import { useTranslations } from "next-intl";
import { CANONICAL_SITE_URL } from "@/lib/seo/siteUrl";
import { CopyButton } from "./CopyButton";

const serverUrl = `${CANONICAL_SITE_URL}/api/mcp`;

export function McpGuide() {
  const t = useTranslations("aiConnections");
  const copyFeedback = { copied: t("copied"), failed: t("copyFailed") };
  const prompts = [
    { title: t("promptUsageTitle"), text: t("promptUsage") },
    { title: t("promptMacroTitle"), text: t("promptMacro") },
    { title: t("promptStocksTitle"), text: t("promptStocks") },
  ];

  return <>
    <section aria-labelledby="mcp-setup" className="space-y-4 rounded-lg border border-fs-border p-4 sm:p-6">
      <h2 id="mcp-setup" className="text-lg font-semibold">{t("setupTitle")}</h2>
      <p className="text-sm leading-6 text-fs-muted">{t("clientRequirement")}</p>
      <ol className="grid list-decimal gap-6 pl-5 marker:font-semibold md:grid-cols-2 md:gap-8">
        <li className="min-w-0 space-y-3">
          <h3 className="font-semibold">{t("remoteTitle")}</h3>
          <p className="text-sm leading-6 text-fs-muted">{t("remoteSetup")}</p>
          <div className="space-y-2 rounded-md border border-fs-border p-3">
            <p className="text-sm font-medium">{t("serverUrl")}</p>
            <code className="block wrap-anywhere rounded bg-fs-bg px-2 py-1 text-sm">{serverUrl}</code>
            <CopyButton value={serverUrl} label={t("copyUrl")} {...copyFeedback} />
          </div>
          <figure className="space-y-2">
            <a href="/templates/mcp-guide/remote-settings.webp" target="_blank" rel="noreferrer" aria-label={t("openSettingsImage")} className="block overflow-hidden rounded-md border border-fs-border">
              <Image src="/templates/mcp-guide/remote-settings.webp" alt={t("settingsAlt")} width={1200} height={1032} unoptimized className="h-auto w-full" />
            </a>
            <figcaption className="text-sm text-fs-muted">{t("settingsCaption")}</figcaption>
          </figure>
        </li>
        <li className="min-w-0 space-y-3">
          <h3 className="font-semibold">{t("authorizeTitle")}</h3>
          <p className="text-sm leading-6 text-fs-muted">{t("authorizeHelp")}</p>
          <p className="text-sm leading-6 text-fs-muted">{t("permissionsHelp")}</p>
          <figure className="space-y-2">
            <a href="/templates/mcp-guide/authorization.webp" target="_blank" rel="noreferrer" aria-label={t("openConsentImage")} className="block overflow-hidden rounded-md border border-fs-border">
              <Image src="/templates/mcp-guide/authorization.webp" alt={t("consentAlt")} width={1520} height={1364} unoptimized className="h-auto w-full" />
            </a>
            <figcaption className="text-sm text-fs-muted">{t("consentCaption")}</figcaption>
          </figure>
        </li>
      </ol>
    </section>

    <section aria-labelledby="mcp-first-query" className="space-y-3">
      <h2 id="mcp-first-query" className="text-lg font-semibold">{t("tryTitle")}</h2>
      <p className="text-sm leading-6 text-fs-muted">{t("tryHelp")}</p>
      <ul className="grid gap-3 sm:grid-cols-3">
        {prompts.map(({ title, text }) => <li key={title} className="flex min-w-0 flex-col gap-2 rounded-lg border border-fs-border p-4">
          <h3 className="font-semibold">{title}</h3>
          <p className="grow text-sm leading-6 text-fs-muted">{text}</p>
          <CopyButton value={text} label={t("copyPrompt", { title })} {...copyFeedback} />
        </li>)}
      </ul>
    </section>

    <section aria-labelledby="mcp-help" className="space-y-2 rounded-lg border border-fs-border p-4 sm:p-6">
      <h2 id="mcp-help" className="text-lg font-semibold">{t("helpTitle")}</h2>
      <details>
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{t("connectProblem")}</summary>
        <p className="text-sm leading-6 text-fs-muted">{t("connectAnswer")}</p>
      </details>
      <details className="border-t border-fs-border">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{t("queryProblem")}</summary>
        <p className="text-sm leading-6 text-fs-muted">{t("queryAnswer")}</p>
      </details>
    </section>
  </>;
}
