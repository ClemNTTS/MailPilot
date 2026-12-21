/** The colour themes of the screens. `key` is the class the stylesheet styles. */
export type ThemeOption = { key: string; label: string; dark: boolean };

export const baseThemes = ["light", "dark", "system"] as const;

export const colourThemes: ThemeOption[] = [
  { key: "theme-ocean", label: "Océan", dark: false },
  { key: "theme-forest", label: "Forêt", dark: false },
  { key: "theme-coral", label: "Corail", dark: false },
  { key: "theme-lavender", label: "Lavande", dark: false },
  { key: "theme-amber", label: "Ambre", dark: false },
  { key: "theme-peony", label: "Pivoine", dark: false },
  { key: "theme-midnight", label: "Minuit", dark: true },
  { key: "theme-aurora", label: "Aurore", dark: true },
  { key: "theme-emerald", label: "Émeraude", dark: true },
  { key: "theme-ember", label: "Braise", dark: true },
];

/** Every value the theme setting accepts, as the server knows them. */
export const themeKeys: string[] = [
  ...baseThemes,
  ...colourThemes.map((theme) => theme.key),
];

export function isTheme(value: unknown): value is string {
  return typeof value === "string" && themeKeys.includes(value);
}

/** Whether a theme is a dark one; `resolved` settles « system ». */
export function isDarkTheme(theme: string | undefined, resolved?: string) {
  if (theme === "system" || !theme) return resolved === "dark";
  if (theme === "dark") return true;
  return colourThemes.some((item) => item.key === theme && item.dark);
}
