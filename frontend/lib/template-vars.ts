export type TemplateVariable = {
  key: string;
  label: string;
  /** What the block becomes in a real message, shown in the preview. */
  example: string;
};

/** The blocks a reply may contain. The server accepts exactly these keys. */
export const replyVariables: TemplateVariable[] = [
  { key: "reference", label: "N° de dossier", example: "SUP-2026-000042" },
  {
    key: "missing_fields",
    label: "Informations manquantes",
    example: "IBAN, extrait Kbis",
  },
  {
    key: "case_title",
    label: "Titre du dossier",
    example: "Onboarding fournisseur — ACME SARL",
  },
  {
    key: "sender_email",
    label: "E-mail du correspondant",
    example: "contact@acme.example",
  },
  {
    key: "comment",
    label: "Commentaire de l’opérateur",
    example: " Merci de répondre avant vendredi.",
  },
];

export type Segment =
  | { type: "text"; text: string }
  | { type: "variable"; variable: TemplateVariable };

/** Splits "Dossier {{reference}} reçu" into text and known blocks; unknown ones stay text. */
export function segments(
  value: string,
  variables: TemplateVariable[] = replyVariables,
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
export function preview(
  value: string,
  variables: TemplateVariable[] = replyVariables,
): string {
  return segments(value, variables)
    .map((item) => (item.type === "text" ? item.text : item.variable.example))
    .join("");
}
