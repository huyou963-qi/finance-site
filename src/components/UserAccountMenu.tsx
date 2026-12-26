"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { localizeHref } from "@/i18n/locales";
import { Link, useLocalePathname } from "@/i18n/navigation";
import { useViewerAccess } from "@/components/ViewerAccessProvider";

export type AuthUser = {
  id: string;
  username: string;
  email: string;
  phone: string;
  emailVerifiedAt: string;
  role: "admin" | "admin_support" | "admin_membership" | "admin_orders" | "user";
  plan: "standard" | "pro";
};

function UserIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.5-6 8-6s8 2 8 6" strokeLinecap="round" />
    </svg>
  );
}

function MenuSection({ title }: { title: string }) {
  return (
    <div className="mt-1 border-t border-fs-border px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-fs-muted first:mt-0 first:border-t-0">
      {title}
    </div>
  );
}

function MenuRow({
  label,
  hint,
  href,
  onClick,
  danger,
  active,
}: {
  label: string;
  hint?: string;
  href?: string;
  onClick?: () => void;
  danger?: boolean;
  active?: boolean;
}) {
  const cls = `flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition hover:bg-fs-elevated ${
    danger ? "text-fs-negative" : active ? "bg-fs-accent-soft text-fs-accent-text" : "text-fs-text"
  }`;
  const inner = (
    <>
      <span>{label}</span>
      {hint ? <span className="text-xs text-fs-muted">{hint}</span> : null}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cls} onClick={onClick}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick}>
      {inner}
    </button>
  );
}

function GuestMenu({ onClose }: { onClose: () => void }) {
  const t = useTranslations("account");
  return (
    <div className="w-72 overflow-hidden rounded-lg border border-fs-border bg-fs-bg shadow-xl">
      <div className="border-b border-fs-border px-4 py-3">
        <p className="text-sm font-medium text-fs-text">{t("guestTitle")}</p>
        <p className="mt-0.5 text-xs text-fs-muted">{t("guestSubtitle")}</p>
      </div>
      <MenuRow label={t("login")} href="/auth" onClick={onClose} />
      <MenuRow label={t("register")} href="/auth?register=1" hint={t("trialHint")} onClick={onClose} />
      <MenuRow label={t("viewPricing")} href="/pricing" onClick={onClose} />
      <div className="flex items-center justify-between border-t border-fs-border px-4 py-2.5 text-xs">
        <Link href="/auth/recover?kind=username" onClick={onClose} className="text-fs-muted hover:text-fs-text">
          {t("findUsername")}
        </Link>
        <Link href="/auth/recover?kind=password" onClick={onClose} className="text-fs-muted hover:text-fs-text">
          {t("forgotPassword")}
        </Link>
      </div>
    </div>
  );
}

function UserMenu({
  user,
  pathname,
  onClose,
  onLogout,
}: {
  user: AuthUser;
  pathname: string;
  onClose: () => void;
  onLogout: () => void;
}) {
  const t = useTranslations("account");
  const verified = Boolean(user.emailVerifiedAt);
  const isAdmin = user.role === "admin";
  const isStaff = user.role.startsWith("admin_");
  const authActive = pathname === "/auth" || pathname.startsWith("/auth/");
  const adminDataActive =
    pathname === "/admin/data-catalog" || pathname.startsWith("/admin/data-catalog/");
  const adminUsersActive = pathname === "/admin/users" || pathname.startsWith("/admin/users/");
  const adminErrorsActive =
    pathname === "/admin/error-reports" || pathname.startsWith("/admin/error-reports/");
  const adminEquityCoverageActive =
    pathname === "/admin/equity-coverage" || pathname.startsWith("/admin/equity-coverage/");
  const adminAnnouncementActive =
    pathname === "/admin/site-announcement" || pathname.startsWith("/admin/site-announcement/");

  const displayEmail = user.email || user.username;

  return (
    <div className="w-80 overflow-hidden rounded-lg border border-fs-border bg-fs-bg shadow-xl">
      <div className="flex items-center gap-3 border-b border-fs-border px-4 py-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fs-accent-soft text-fs-accent-text">
          <UserIcon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fs-text">{displayEmail}</p>
          <p className="text-xs text-fs-muted">
            {user.username}
            {isAdmin ? t("roleAdmin") : isStaff ? t("roleStaff") : ""}
            {verified ? t("verified") : t("unverified")}
          </p>
        </div>
      </div>

      <MenuSection title={t("sectionAccount")} />
      <MenuRow label={t("profile")} href="/auth" active={authActive} onClick={onClose} />
      <MenuRow
        label={t("upgradePro")}
        href="/pricing"
        hint={user.plan === "pro" ? t("renew") : t("priceFrom")}
        active={pathname === "/pricing" || pathname.startsWith("/pricing/")}
        onClick={onClose}
      />
      {!verified ? <MenuRow label={t("verifyEmail")} href="/auth/verify" onClick={onClose} /> : null}

      <MenuSection title={t("sectionPreferences")} />
      <MenuRow label={t("macroCharts")} href="/macro" onClick={onClose} />

      {isAdmin || isStaff ? (
        <>
          <MenuSection title={t("sectionAdmin")} />
          {isAdmin ? <>
          <MenuRow
            label={t("adminDataCatalog")}
            href="/admin/data-catalog"
            active={adminDataActive}
            onClick={onClose}
          />
          </> : null}
          <MenuRow
            label={t("adminUsers")}
            href="/admin/users"
            active={adminUsersActive}
            onClick={onClose}
          />
          {isAdmin ? <><MenuRow
            label={t("adminFeatureAccess")}
            href="/admin/feature-access"
            active={
              pathname === "/admin/feature-access" ||
              pathname.startsWith("/admin/feature-access/")
            }
            onClick={onClose}
          />
          <MenuRow
            label={t("adminAnnouncement")}
            href="/admin/site-announcement"
            active={adminAnnouncementActive}
            onClick={onClose}
          />
          </> : null}
          {(isAdmin || user.role === "admin_orders" || user.role === "admin_membership") ? <MenuRow
            label={t("adminOrders")}
            href="/admin/orders"
            active={pathname === "/admin/orders" || pathname.startsWith("/admin/orders/")}
            onClick={onClose}
          /> : null}
          {isAdmin ? <MenuRow
            label={t("adminFeedback")}
            href="/admin/error-reports"
            active={adminErrorsActive}
            onClick={onClose}
          /> : null}
          {isAdmin ? <MenuRow
            label={t("adminEquityCoverage")}
            href="/admin/equity-coverage"
            active={adminEquityCoverageActive}
            onClick={onClose}
          /> : null}
        </>
      ) : null}

      <MenuSection title={t("sectionGeneral")} />
      <MenuRow
        label={t("logout")}
        danger
        onClick={() => {
          onClose();
          onLogout();
        }}
      />
    </div>
  );
}

export function UserAccountMenu() {
  const t = useTranslations("account");
  const locale = useLocale();
  const pathname = useLocalePathname();
  const sharedViewer = useViewerAccess();
  const [open, setOpen] = useState(false);
  const [fallbackUser, setFallbackUser] = useState<AuthUser | null>(null);
  const [fallbackLoaded, setFallbackLoaded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const loadUser = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store", signal });
      if (!res.ok) {
        setFallbackUser(null);
        return;
      }
      const j = (await res.json()) as { user?: AuthUser };
      setFallbackUser(j.user ?? null);
    } catch {
      if (!signal?.aborted) setFallbackUser(null);
    } finally {
      if (!signal?.aborted) setFallbackLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (sharedViewer) return;
    const ac = new AbortController();
    loadUser(ac.signal).catch(() => {});
    return () => ac.abort();
  }, [sharedViewer, pathname, loadUser]);

  const user = sharedViewer ? sharedViewer.user : fallbackUser;
  const loaded = sharedViewer ? sharedViewer.userLoaded : fallbackLoaded;

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = localizeHref("/auth", locale);
  };

  const authActive = pathname === "/auth" || pathname.startsWith("/auth/");

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={user ? t("menuLabel") : t("login")}
        title={user ? t("menuTitle", { username: user.username }) : t("login")}
        onClick={() => setOpen((v) => !v)}
        className={`rounded-md p-2 transition outline-none focus-visible:ring-2 focus-visible:ring-fs-accent/50 ${
          open || (authActive && !user)
            ? "bg-fs-accent-soft text-fs-accent-text ring-1 ring-fs-accent/25"
            : "text-fs-muted hover:bg-fs-elevated hover:text-fs-text"
        }`}
      >
        <UserIcon className="h-5 w-5" />
      </button>
      {open && loaded ? (
        <div className="absolute right-0 top-full z-50 mt-2" role="menu">
          {user ? (
            <UserMenu user={user} pathname={pathname} onClose={() => setOpen(false)} onLogout={logout} />
          ) : (
            <GuestMenu onClose={() => setOpen(false)} />
          )}
        </div>
      ) : null}
    </div>
  );
}
