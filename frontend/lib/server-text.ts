// Some sentences are written by the server, in French, and often kept as they were written:
// the reason of a decision, the cause of a problem, a line of the activity log, a setup
// step. For another language the screens look the French sentence up, as gettext does:
// the sentence is the key. `{0}`, `{1}`… stand for what the server computed (a name, a
// count), which is carried over as it is.

export type ServerTexts = (text: string) => string;

/** The fields of an answer where the server writes its own sentences. */
const sentenceFields = new Set([
  "cause",
  "comment",
  "conclusion",
  "console_label",
  "credential_hint",
  "description",
  "detail",
  "error",
  "explanation",
  "label",
  "last_delivery_error",
  "last_sync_error",
  "message",
  "note",
  "notice",
  "reason",
  "recommended_actions",
  "resolution",
  "security_reason",
  "service",
  "setup_steps",
  "suggestion",
  "summary",
  "text",
  "title",
  "username_hint",
  "who",
]);

const placeholder = /\{(\d+)\}/g;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Pattern = {
  match: RegExp;
  order: number[];
  english: string;
  weight: number;
};

function pattern(french: string, english: string): Pattern | null {
  const fixed = french.replace(placeholder, "");
  // A template that is almost only computed values would match anything.
  if (fixed.trim().length < 6) return null;
  const order: number[] = [];
  const source = french
    .split(placeholder)
    .map((part, index) => {
      if (index % 2 === 0) return escaped(part);
      order.push(Number(part));
      return "([\\s\\S]+?)";
    })
    .join("");
  return {
    match: new RegExp(`^${source}$`),
    order,
    english,
    weight: fixed.length,
  };
}

/** A translator from the catalogue: French sentence or template → the other language. */
export function serverTexts(catalogue: Record<string, string>): ServerTexts {
  const exact = new Map<string, string>();
  const patterns: Pattern[] = [];
  for (const [french, english] of Object.entries(catalogue)) {
    if (!placeholder.test(french)) exact.set(french, english);
    else {
      const built = pattern(french, english);
      if (built) patterns.push(built);
    }
    placeholder.lastIndex = 0;
  }
  // The most precise template first.
  patterns.sort((a, b) => b.weight - a.weight);
  const known = new Map<string, string>();

  function whole(text: string, depth: number): string | null {
    const direct = exact.get(text);
    if (direct !== undefined) return direct;
    for (const { match, order, english } of patterns) {
      const found = match.exec(text);
      if (!found) continue;
      const values = new Map<number, string>();
      order.forEach((position, index) => {
        const value = found[index + 1];
        // What was computed may itself be a sentence of the server.
        values.set(
          position,
          depth < 2 ? (whole(value, depth + 1) ?? value) : value,
        );
      });
      return english.replace(
        placeholder,
        (_, position) => values.get(Number(position)) ?? "",
      );
    }
    return null;
  }

  return (text) => {
    if (!text || text.length > 2000) return text;
    const cached = known.get(text);
    if (cached !== undefined) return cached;
    const trimmed = text.trim();
    let result = whole(trimmed, 0);
    if (result === null) {
      // Several sentences put end to end: each one on its own.
      const pieces = trimmed.split(/(?<=[.!?…])(\s+)/);
      if (pieces.length > 1) {
        let changed = false;
        const said = pieces.map((piece, index) => {
          if (index % 2 === 1) return piece;
          const one = whole(piece, 0);
          if (one !== null) changed = true;
          return one ?? piece;
        });
        if (changed) result = said.join("");
      }
    }
    const final = result ?? text;
    if (known.size < 5000) known.set(text, final);
    return final;
  };
}

/** An answer of the server, its own sentences said in the language of the screens. */
export function translated<T>(body: T, say: ServerTexts, field = ""): T {
  if (typeof body === "string")
    return (sentenceFields.has(field) ? say(body) : body) as T;
  if (Array.isArray(body))
    return body.map((item) => translated(item, say, field)) as T;
  if (body && typeof body === "object") {
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body))
      copy[key] = translated(value, say, key);
    return copy as T;
  }
  return body;
}
