"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { type SessionUser, useSession } from "@/components/session";
import type { components } from "@/lib/api-schema";
import {
  colourClasses,
  darkThemes,
  isSideTheme,
  isThemeMode,
  lightThemes,
  type ThemeColour,
  type ThemeMode,
  type ThemeSide,
  themeStorage,
} from "@/lib/themes";

const changed = "mailpilot-theme";

type Preferences = components["schemas"]["PreferencesIn"];
/** What a choice changes: the mode or the colour of one side, as the account keeps them. */
type Change = {
  [K in "theme" | "theme_light" | "theme_dark"]?: NonNullable<Preferences[K]>;
};

function stored(side: ThemeSide): ThemeColour {
  try {
    const value = window.localStorage.getItem(themeStorage[side]);
    return isSideTheme(side, value) ? value : side;
  } catch {
    return side;
  }
}

function store(side: ThemeSide, value: ThemeColour) {
  try {
    window.localStorage.setItem(themeStorage[side], value);
  } catch {
    // Private browsing: the colour holds for this page only.
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

/** The colour kept for each side in this browser. */
function useColours(): Record<ThemeSide, ThemeColour> {
  const pair = useSyncExternalStore(
    subscribe,
    () => `${stored("light")}|${stored("dark")}`,
    () => "light|dark",
  );
  const [light, dark] = pair.split("|") as [ThemeColour, ThemeColour];
  return { light, dark };
}

/** Wears the colour of the side in use. The mode's own class (`light`, `dark`) is set by
 *  next-themes; a colour is one more class next to it. */
export function ThemeColours() {
  const { resolvedTheme } = useTheme();
  const colours = useColours();
  const colour = resolvedTheme === "dark" ? colours.dark : colours.light;
  useEffect(() => {
    const classes = document.documentElement.classList;
    classes.remove(...colourClasses.filter((key) => key !== colour));
    if (colourClasses.includes(colour)) classes.add(colour);
  }, [colour]);
  return null;
}

/** The mode and the two colours in use, and a way to change each that the account keeps. */
export function useThemeChoice() {
  const { theme, setTheme } = useTheme();
  const colours = useColours();
  const client = useQueryClient();
  const t = useTranslations("theme");

  function save(change: Change) {
    client.setQueryData<SessionUser>(["session"], (current) =>
      current ? { ...current, ...change } : current,
    );
    api.patch("/api/v1/auth/preferences", { body: change }).catch(() => {
      toast.error(t("notSaved"));
    });
  }

  return {
    mode: (isThemeMode(theme) ? theme : "system") as ThemeMode,
    colours,
    chooseMode(value: string) {
      if (!isThemeMode(value)) return;
      setTheme(value);
      save({ theme: value });
    },
    /** Sets the colour worn on one side; the mode stays as it is. */
    chooseColour(side: ThemeSide, value: string) {
      if (side === "light") {
        const colour = lightThemes.find((key) => key === value);
        if (!colour) return;
        store(side, colour);
        save({ theme_light: colour });
      } else {
        const colour = darkThemes.find((key) => key === value);
        if (!colour) return;
        store(side, colour);
        save({ theme_dark: colour });
      }
    },
  };
}

/** Applies what the account keeps: mode and colours follow the person to any browser. */
export function ThemeSync() {
  const session = useSession().data;
  const { setTheme } = useTheme();
  const mode = session?.theme;
  const light = session?.theme_light;
  const dark = session?.theme_dark;
  useEffect(() => {
    if (isThemeMode(mode)) setTheme(mode);
    if (isSideTheme("light", light) && light !== stored("light"))
      store("light", light);
    if (isSideTheme("dark", dark) && dark !== stored("dark"))
      store("dark", dark);
  }, [mode, light, dark, setTheme]);
  return null;
}
