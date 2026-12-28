import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The shape of an answer of the API comes from the generated contract, through the typed
// client of app/api.ts. Nothing else gives one a type by hand.
const ROOTS = ["app", "components", "lib"];
const BY_HAND = [/\.json\(\)\)? as /, /\bapiJson</, /\bapiList</];
const TYPED_CALL = /\bapi\.(get|post|put|patch|delete)</;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe("answers of the API", () => {
  it("are never given a type by hand", () => {
    const found = ROOTS.flatMap(sources).flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          [...BY_HAND, TYPED_CALL].some((pattern) => pattern.test(line))
            ? [`${path}:${index + 1}`]
            : [],
        ),
    );
    expect(found).toEqual([]);
  });
});
