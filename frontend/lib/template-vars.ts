import type { T } from "./i18n";

export type TemplateVariable = {
  key: string;
  label: string;
  /** What the block becomes in a real message, shown in the preview. */
  example: string;
};

/** The blocks a reply may contain. The server accepts exactly these keys. */
export const replyVariableKeys = [
  "reference",
  "missing_fields",
  "case_title",
  "sender_email",
  "comment",
] as const;

/** The same blocks, named and illustrated in the language of the screens. */
export function replyVariables(t: T): TemplateVariable[] {
  const examples: Record<(typeof replyVariableKeys)[number], string> = {
    reference: "SUP-2026-000042",
    missing_fields: t("templateVars.example.missing_fields"),
    case_title: t("templateVars.example.case_title"),
    sender_email: "contact@acme.example",
    // The comment follows a sentence of the reply: it brings its own space.
    comment: ` ${t("templateVars.example.comment")}`,
  };
  return replyVariableKeys.map((key) => ({
    key,
    label: t(`templateVars.label.${key}`),
    example: examples[key],
  }));
}

export type Segment =
  | { type: "text"; text: string }
  | { type: "variable"; variable: TemplateVariable };

/** Splits "Dossier {{reference}} reçu" into text and known blocks; unknown ones stay text. */
export function segments(
  value: string,
  variables: TemplateVariable[],
): Segment[] {
  const known = new Map(variables.map((item) => [item.key, item]));
  const result: Segment[] = [];
  let text = "";
  let cursor = 0;
  for (const match of value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
    const variable = known.get(match[1]);
    text += value.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (!variable) {
      text += match[0];
      continue;
    }
    if (text) result.push({ type: "text", text });
    text = "";
    result.push({ type: "variable", variable });
  }
  text += value.slice(cursor);
  if (text) result.push({ type: "text", text });
  return result;
}

/** The message as the recipient would read it, with example values. */
export function preview(value: string, variables: TemplateVariable[]): string {
  return segments(value, variables)
    .map((item) => (item.type === "text" ? item.text : item.variable.example))
    .join("");
}
