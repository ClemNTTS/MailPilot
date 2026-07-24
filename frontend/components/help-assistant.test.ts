import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("keeps the help assistant global, contextual and absent from public routes", () => {
  const source = readFileSync(resolve(process.cwd(), "components/help-assistant.tsx"), "utf8");
  expect(source).toContain('pathname === "/login" || pathname.startsWith("/portal/")');
  expect(source).toContain('page_context: pathname');
  expect(source).toContain('queryKey: ["help-suggestions", pathname]');
  expect(source).toContain('setMessage("")');
  expect(source).toContain("Ouvrir l’assistant d’aide");
});
