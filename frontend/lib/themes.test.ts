import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { colourThemes, isDarkTheme, isTheme, themeKeys } from "./themes";

const stylesheet = readFileSync(join(__dirname, "../app/styles.css"), "utf8");

describe("themes", () => {
  it("offers light, dark, system and ten colour themes", () => {
    expect(colourThemes).toHaveLength(10);
    expect(themeKeys).toHaveLength(13);
    expect(new Set(themeKeys).size).toBe(13);
  });

  it("has a block of colours in the stylesheet for each colour theme", () => {
    for (const theme of colourThemes) {
      expect(stylesheet, theme.key).toContain(`.${theme.key} {`);
    }
  });

  it("switches the dark variants on for the dark themes and only them", () => {
    const variant = stylesheet.match(/@custom-variant dark \((.*)\);/)?.[1];
    for (const theme of colourThemes) {
      expect(variant?.includes(`.${theme.key} *`), theme.key).toBe(theme.dark);
    }
  });

  it("tells a dark theme from a light one", () => {
    expect(isDarkTheme("theme-midnight")).toBe(true);
    expect(isDarkTheme("theme-ocean")).toBe(false);
    expect(isDarkTheme("dark")).toBe(true);
    expect(isDarkTheme("system", "dark")).toBe(true);
    expect(isDarkTheme("system", "light")).toBe(false);
    expect(isDarkTheme(undefined)).toBe(false);
  });

  it("refuses a value that is not a theme", () => {
    expect(isTheme("theme-ocean")).toBe(true);
    expect(isTheme("neon")).toBe(false);
    expect(isTheme(null)).toBe(false);
  });
});
