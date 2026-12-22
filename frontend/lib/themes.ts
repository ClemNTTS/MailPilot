/** How the screens look: a mode, and the colour worn on each side.
 *
 *  « light » and « dark » are the base colours. Every other one is a class the stylesheet
 *  styles, added next to the mode's own class. Each key names its colour in the messages:
 *  `theme.names.<key>`. */
export const themeModes = ["light", "dark", "system"] as const;
export type ThemeMode = (typeof themeModes)[number];

export const lightThemes = [
  "light",
  "theme-ocean",
  "theme-forest",
  "theme-coral",
  "theme-lavender",
  "theme-amber",
  "theme-peony",
] as const;

export const darkThemes = [
  "dark",
  "theme-midnight",
  "theme-aurora",
  "theme-emerald",
  "theme-ember",
] as const;

export type ThemeSide = "light" | "dark";
export const sideThemes = { light: lightThemes, dark: darkThemes } as const;
export type ThemeColour =
  (typeof lightThemes)[number] | (typeof darkThemes)[number];

/** The classes a colour can add to the page; the two base colours add none. */
export const colourClasses: string[] = [...lightThemes, ...darkThemes].filter(
  (key) => key.startsWith("theme-"),
);

export function isThemeMode(value: unknown): value is ThemeMode {
  return (themeModes as readonly unknown[]).includes(value);
}

export function isSideTheme(
  side: ThemeSide,
  value: unknown,
): value is ThemeColour {
  return (sideThemes[side] as readonly unknown[]).includes(value);
}

/** Where this browser keeps each side's colour, to wear it before the account is read. */
export const themeStorage = {
  light: "mailpilot-theme-light",
  dark: "mailpilot-theme-dark",
} as const;

/** Runs before the first paint: wears the colour of the side in use, so that the page
 *  never shows the base colour first. Mirrors what `ThemeColours` does once React runs. */
export const themeBootScript = `(function(){try{var m=localStorage.getItem("theme")||"system";var d=m==="dark"||(m==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);var c=localStorage.getItem(d?"${themeStorage.dark}":"${themeStorage.light}");if(c&&/^theme-[a-z]+$/.test(c))document.documentElement.classList.add(c)}catch(e){}})()`;
