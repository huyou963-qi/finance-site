export function readMacroReplaceKey(): string | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get("replace") !== "1") return null;
  const key = params.get("key")?.trim();
  return key || null;
}
