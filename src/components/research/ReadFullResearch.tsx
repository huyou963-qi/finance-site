import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { researchAuthHref } from "@/lib/auth/researchReturn";

export async function ReadFullResearch({ path, guest, kind }: {
  path: string;
  guest: boolean;
  kind: "weekly" | "article";
}) {
  const t = await getTranslations("researchPreview");
  return (
    <aside className="my-6 space-y-3 rounded-xl border border-fs-border bg-fs-elevated p-4 sm:p-5">
      <h2 className="text-base font-semibold text-fs-text">{t(kind === "weekly" ? "weeklyFull" : "articleFull")}</h2>
      <p className="text-sm leading-6 text-fs-secondary">{t(kind === "weekly" ? "weeklyBenefits" : "articleBenefits")}</p>
      <div className="flex flex-wrap items-center gap-4">
        <Link data-research-trial={guest || undefined} href={guest ? researchAuthHref(path, true) : "/pricing"} className="rounded-lg bg-fs-accent px-4 py-2.5 text-sm font-medium text-white">
          {t(guest ? "startTrial" : "upgrade")}
        </Link>
        {guest && <Link href={researchAuthHref(path)} className="text-sm text-fs-accent-text underline">{t("signIn")}</Link>}
      </div>
    </aside>
  );
}
