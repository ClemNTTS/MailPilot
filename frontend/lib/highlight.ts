export type Segment = { text: string; match: boolean };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits `text` around the first occurrence of `excerpt`.
 * Case and whitespace differences are tolerated: extracted text often
 * breaks lines where the model's quote does not.
 */
export function highlightExcerpt(text: string, excerpt?: string): Segment[] {
  const needle = excerpt?.trim();
  if (!text || !needle) return [{ text, match: false }];
  const pattern = needle.split(/\s+/).map(escapeRegExp).join("\\s+");
  const found = new RegExp(pattern, "i").exec(text);
  if (!found) return [{ text, match: false }];
  const end = found.index + found[0].length;
  return [
    { text: text.slice(0, found.index), match: false },
    { text: found[0], match: true },
    { text: text.slice(end), match: false },
  ].filter((segment) => segment.text.length > 0);
}

export function containsExcerpt(text: string, excerpt?: string): boolean {
  return highlightExcerpt(text, excerpt).some((segment) => segment.match);
}
