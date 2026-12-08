export interface CitationTrigger {
  /** Start index of the '@' character in the text. */
  start: number;
  /** Partial query typed after '@'. */
  query: string;
}

const CITATION_TRIGGER_RE = /(^|[\s([{;])@([^\s@\];)]*)$/;

/**
 * Detect an active '@' citation trigger immediately before the cursor.
 * Returns null when the caret is not in a citation context (e.g. inside
 * an email address, code span content without whitespace boundary, or
 * after the token was already closed with ']').
 */
export function findCitationTrigger(text: string, cursorOffset: number): CitationTrigger | null {
  const before = text.slice(0, Math.max(0, cursorOffset));
  const match = CITATION_TRIGGER_RE.exec(before);
  if (!match) return null;
  const query = match[2] ?? "";
  return { start: cursorOffset - query.length - 1, query };
}

/**
 * Replace the active trigger with a `[@key]` token and return the new text
 * plus the cursor position right after the inserted token.
 */
export function insertCitationToken(
  text: string,
  trigger: CitationTrigger,
  citationKey: string,
): { text: string; cursor: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.start + 1 + trigger.query.length);
  const token = `[@${citationKey}]`;
  return { text: `${before}${token}${after}`, cursor: before.length + token.length };
}

/** Build the Markdown references block appended by the bibliography generator. */
export function buildBibliographyMarkdown(
  heading: string,
  formattedReferences: string[],
): string {
  const lines = formattedReferences.map((ref) => `- ${ref}`);
  return `\n\n${heading}\n\n${lines.join("\n")}\n`;
}
