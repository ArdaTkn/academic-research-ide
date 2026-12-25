/**
 * Allow only explicit http:// and https:// URLs for external links and window.open.
 * Rejects javascript:, data:, vbscript:, file:, and malformed URLs.
 */
export function safeHttpUrl(raw: string | null | undefined): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}
