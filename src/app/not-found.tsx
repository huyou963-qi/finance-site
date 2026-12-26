import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

export default async function NotFound() {
  const [tErr, tCommon, tNav] = await Promise.all([
    getTranslations("errors"),
    getTranslations("common"),
    getTranslations("nav"),
  ]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-start justify-center gap-4 px-4 py-16 text-fs-text">
      <span className="rounded-full border border-fs-border bg-fs-elevated px-2.5 py-0.5 font-mono text-xs text-fs-muted">
        404
      </span>
      <h1 className="text-2xl font-semibold tracking-tight">{tErr("notFoundTitle")}</h1>
      <p className="text-sm leading-relaxed text-fs-muted">{tErr("notFoundBody")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Link
          href="/"
          className="rounded-md bg-fs-accent px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
        >
          {tCommon("backHome")}
        </Link>
        <Link
          href="/macro"
          className="rounded-md border border-fs-border px-4 py-2 text-sm text-fs-text transition hover:bg-fs-elevated"
        >
          {tNav("macro")}
        </Link>
        <Link
          href="/markets"
          className="rounded-md border border-fs-border px-4 py-2 text-sm text-fs-text transition hover:bg-fs-elevated"
        >
          {tNav("markets")}
        </Link>
      </div>
    </div>
  );
}
