import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";

import en from "../messages/en";
import fr from "../messages/fr";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>(
    (all, [key, value]) =>
      typeof value === "string"
        ? { ...all, [prefix + key]: value }
        : { ...all, ...flatten(value, `${prefix}${key}.`) },
    {},
  );
}

type Node = {
  type: number;
  value?: string;
  options?: Record<string, { value: Node[] }>;
  children?: Node[];
};

function names(nodes: Node[]): string[] {
  return nodes.flatMap((node) => [
    // 0 is literal text, 7 the `#` of a plural, 8 a tag: none of them is a variable.
    ...(node.value !== undefined && ![0, 7, 8].includes(node.type)
      ? [node.value]
      : []),
    ...Object.values(node.options ?? {}).flatMap((option) =>
      names(option.value),
    ),
    ...names(node.children ?? []),
  ]);
}

/** The names a message expects to be given: `{count}`, `{page}`… read from the parsed message. */
function variables(message: string): string[] {
  const ast = new IntlMessageFormat(message, "fr").getAst() as Node[];
  return [...new Set(names(ast))].sort();
}

const french = flatten(fr);
const english = flatten(en);

describe("messages", () => {
  it("exist in every language, key for key", () => {
    expect(Object.keys(english).sort()).toEqual(Object.keys(french).sort());
  });

  it("are never left empty", () => {
    for (const [key, value] of Object.entries({ ...french, ...english })) {
      expect(value.trim(), key).not.toBe("");
    }
  });

  it("are valid ICU messages", () => {
    for (const [locale, catalogue] of [
      ["fr", french],
      ["en", english],
    ] as const) {
      for (const [key, value] of Object.entries(catalogue)) {
        expect(
          () => new IntlMessageFormat(value, locale),
          `${locale} ${key}`,
        ).not.toThrow();
      }
    }
  });

  it("take the same variables in every language", () => {
    for (const key of Object.keys(french)) {
      expect(variables(english[key] ?? ""), key).toEqual(
        variables(french[key]),
      );
    }
  });
});

// What leaves for a sender is written in the organisation's language, whatever the
// language of the person at the screen: these starting texts are not translated.
describe("texts sent to senders", () => {
  it("are the same in every language", () => {
    expect(en.caseTypes.replies.defaults).toEqual(
      fr.caseTypes.replies.defaults,
    );
    expect(en.cases.detail.portal.documentsDefault).toBe(
      fr.cases.detail.portal.documentsDefault,
    );
  });
});
