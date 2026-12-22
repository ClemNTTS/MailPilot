import type { useTranslations } from "use-intl";

/**
 * The root translator, as `useTranslations()` returns it without a namespace. Label helpers
 * take it as their first argument: `statusLabel(t, status)`.
 */
export type T = ReturnType<typeof useTranslations<never>>;

/** The languages the screens exist in. French is the source: every text is written there first. */
export const locales = ["fr", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "fr";

/** Each language, named in itself: someone who landed on the wrong one still finds theirs. */
export const localeNames: Record<Locale, string> = {
  fr: "Français",
  en: "English",
};

/** Remembers the language between visits and before sign-in. Not a secret: plain cookie. */
export const localeCookie = "mailpilot_locale";

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (locales as readonly string[]).includes(value)
  );
}

/** The first language of an `Accept-Language` header that the screens exist in. */
export function localeFromHeader(header: string | null | undefined): Locale {
  for (const part of (header ?? "").split(",")) {
    const tag = part.split(";")[0]?.trim().toLowerCase().split("-")[0];
    if (isLocale(tag)) return tag;
  }
  return defaultLocale;
}

/** `fr` → `fr-FR`: what `Intl` and `toLocaleString` expect. */
export function intlLocale(locale: Locale): string {
  return locale === "en" ? "en-GB" : "fr-FR";
}
