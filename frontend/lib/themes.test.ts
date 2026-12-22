import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import en from "../messages/en";
import fr from "../messages/fr";
import {
  colourClasses,
  darkThemes,
  isSideTheme,
  isThemeMode,
  lightThemes,
} from "./themes";

const stylesheet = readFileSync(join(__dirname, "../app/styles.css"), "utf8");

describe("themes", () => {
  it("offers the base colour and six more in light, the base and four more in dark", () => {
    expect(lightThemes).toHaveLength(7);
    expect(darkThemes).toHaveLength(5);
    expect(lightThemes[0]).toBe("light");
    expect(darkThemes[0]).toBe("dark");
    expect(colourClasses).toHaveLength(10);
  });

  it("has a block of colours in the stylesheet for each colour, base ones included", () => {
    for (const key of [...lightThemes, ...darkThemes]) {
      expect(stylesheet, key).toMatch(
        new RegExp(`\\.${key}[ ,][^{]*\\{|\\.${key} \\{`),
      );
    }
  });

  it("declares each dark colour as dark, and no light one", () => {
    for (const key of colourClasses) {
      const block = stylesheet
        .slice(stylesheet.indexOf(`.${key} {`))
        .split("}")[0];
      const dark = (darkThemes as readonly string[]).includes(key);
      expect(block, key).toContain(`color-scheme: ${dark ? "dark" : "light"};`);
    }
  });

  it("names every colour in every language", () => {
    for (const key of [...lightThemes, ...darkThemes]) {
      expect(fr.theme.names[key], key).toBeTruthy();
      expect(en.theme.names[key], key).toBeTruthy();
    }
  });

  it("keeps each colour on its side", () => {
    expect(isSideTheme("light", "theme-peony")).toBe(true);
    expect(isSideTheme("light", "theme-aurora")).toBe(false);
    expect(isSideTheme("dark", "dark")).toBe(true);
    expect(isSideTheme("dark", "light")).toBe(false);
    expect(isThemeMode("system")).toBe(true);
    expect(isThemeMode("theme-ocean")).toBe(false);
  });
});
