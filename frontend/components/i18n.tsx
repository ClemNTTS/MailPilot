"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { IntlProvider } from "use-intl";

import { apiJson, setErrorMessages, setServerTexts } from "@/app/api";
import { type SessionUser, useSession } from "@/components/session";
import { isLocale, type Locale, localeCookie } from "@/lib/i18n";
import { serverTexts } from "@/lib/server-text";
import en from "@/messages/en";
import errorsEn from "@/messages/errors.en.json";
import fr from "@/messages/fr";
import serverEn from "@/messages/server.en.json";

const catalogues = { fr, en } as const;

/** What the server says in French, said in the language of the screens, by error code. */
function errorsFor(locale: Locale): Record<string, string> {
  return locale === "en"
    ? { ...errorsEn, generic: en.common.genericError }
    : { generic: fr.common.genericError };
}

/** The sentences the server writes in French, said in the language of the screens. */
const serverSays = { fr: null, en: serverTexts(serverEn) } as const;

const LocaleContext = createContext<{
  locale: Locale;
  setLocale: (value: Locale) => void;
}>({ locale: "fr", setLocale: () => {} });

export function I18nProvider({
  initial,
  children,
}: {
  initial: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initial);
  // Set while rendering: a request sent by a child's first effect already gets them.
  setErrorMessages(errorsFor(locale));
  setServerTexts(serverSays[locale]);

  // What is already on screen was read in the previous language: read it again.
  const client = useQueryClient();
  const read = useRef(locale);
  useEffect(() => {
    if (read.current === locale) return;
    read.current = locale;
    client.invalidateQueries({
      predicate: (query) => query.queryKey[0] !== "session",
    });
  }, [client, locale]);

  const setLocale = useCallback((value: Locale) => {
    setLocaleState(value);
    document.documentElement.lang = value;
    document.cookie = `${localeCookie}=${value}; path=/; max-age=31536000; samesite=lax`;
  }, []);
  const context = useMemo(() => ({ locale, setLocale }), [locale, setLocale]);

  return (
    <LocaleContext.Provider value={context}>
      <IntlProvider
        locale={locale}
        messages={catalogues[locale]}
        timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      >
        {children}
      </IntlProvider>
    </LocaleContext.Provider>
  );
}

/** The language in use, and a way to choose another that the account remembers. */
export function useLanguageChoice() {
  const { locale, setLocale } = useContext(LocaleContext);
  const client = useQueryClient();

  function choose(value: string) {
    if (!isLocale(value)) return;
    setLocale(value);
    client.setQueryData<SessionUser>(["session"], (current) =>
      current ? { ...current, language: value } : current,
    );
    apiJson("/api/v1/auth/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: value }),
    }).catch(() => {
      toast.error(catalogues[value].language.notSaved);
    });
  }

  return { locale, choose };
}

/** Applies the language kept with the account; none kept leaves the browser's. */
export function LanguageSync() {
  const stored = useSession().data?.language;
  const { locale, setLocale } = useContext(LocaleContext);
  useEffect(() => {
    if (isLocale(stored) && stored !== locale) setLocale(stored);
    // Only when the account's language arrives or changes, not on each local switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored]);
  return null;
}
