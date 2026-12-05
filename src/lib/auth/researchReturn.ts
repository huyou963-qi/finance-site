/** Return only to the public research routes that initiate this sign-in flow. */
export function researchReturnPath(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 1000 || /[\\\x00-\x20]/.test(input)) return null;
  const allowed = /^\/(?:en\/)?(?:weekly|articles\/[a-z0-9-]+|articles\/charts\/[a-zA-Z0-9_-]+(?::|%3[Aa])[0-5])(?:\?|$)/;
  if (!allowed.test(input)) return null;
  const url = new URL(input, "https://research.invalid");
  if (url.hash || url.origin !== "https://research.invalid") return null;
  const prefix = url.pathname.startsWith("/en/") ? "/en" : "";
  const path = url.pathname.slice(prefix.length);
  const query = new URLSearchParams();
  if (path === "/weekly") {
    const report = url.searchParams.get("report");
    if (report && /^[a-zA-Z0-9_-]{1,100}$/.test(report)) query.set("report", report);
  }
  if (path.startsWith("/articles/charts/")) {
    const start = url.searchParams.get("startDate");
    const end = url.searchParams.get("endDate");
    if (start && end && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end) {
      query.set("startDate", start);
      query.set("endDate", end);
    }
  }
  return `${prefix}${path}${query.size ? `?${query}` : ""}`;
}

export function researchAuthHref(path: string, register = false): string {
  const params = new URLSearchParams({ next: path });
  if (register) params.set("register", "1");
  return `/auth?${params}`;
}
