"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { useEffect } from "react";
import { toast } from "sonner";

import { apiJson } from "@/app/api";
import { type SessionUser, useSession } from "@/components/session";
import { isTheme } from "@/lib/themes";

/** The theme in use, and a way to choose another that the account remembers. */
export function useThemeChoice() {
  const { theme, setTheme } = useTheme();
  const client = useQueryClient();

  function choose(value: string) {
    if (!isTheme(value)) return;
    setTheme(value);
    client.setQueryData<SessionUser>(["session"], (current) =>
      current ? { ...current, theme: value } : current,
    );
    apiJson("/api/v1/auth/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: value }),
    }).catch(() => {
      toast.error(
        "Le thème est appliqué ici, mais n’a pas pu être enregistré sur votre compte.",
      );
    });
  }

  return { theme: theme ?? "system", choose };
}

/** Applies the theme kept with the account: it follows the person to any browser. */
export function ThemeSync() {
  const stored = useSession().data?.theme;
  const { setTheme } = useTheme();
  useEffect(() => {
    if (isTheme(stored)) setTheme(stored);
  }, [stored, setTheme]);
  return null;
}
