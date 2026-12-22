"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { visibleNavigation } from "@/lib/navigation";
import type { Can } from "@/lib/permissions";

export function CommandPalette({ can }: { can: Can }) {
  const router = useRouter();
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((current) => !current);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  const search = query.trim();

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="w-9 justify-start px-0 text-muted-foreground sm:w-64 sm:px-3"
        onClick={() => setOpen(true)}
        aria-label={t("shell.openSearch")}
      >
        <Search data-icon="inline-start" className="max-sm:mx-auto" />
        <span className="max-sm:hidden">{t("shell.searchButton")}</span>
        <kbd className="ml-auto rounded border bg-muted px-1.5 font-mono text-[10px] max-sm:hidden">
          Ctrl K
        </kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t("shell.searchTitle")}
        description={t("shell.searchDescription")}
      >
        <CommandInput
          placeholder={t("shell.searchPlaceholder")}
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          <CommandEmpty>{t("shell.searchEmpty")}</CommandEmpty>
          {search.length > 1 && can("cases.view") && (
            <CommandGroup heading={t("nav.items.cases")}>
              <CommandItem
                value={`rechercher dossiers ${search}`}
                onSelect={() =>
                  // A reference typed here may be a finished case: search them all.
                  go(`/cases?scope=all&q=${encodeURIComponent(search)}`)
                }
              >
                <Search />
                {t("shell.searchCases", { query: search })}
              </CommandItem>
            </CommandGroup>
          )}
          {visibleNavigation(can).map((group) => (
            <CommandGroup key={group.id} heading={t(`nav.groups.${group.id}`)}>
              {group.items.map((item) => (
                <CommandItem
                  key={item.href}
                  value={t(`nav.items.${item.id}`)}
                  keywords={
                    item.keywords && item.id === "work"
                      ? t("nav.keywords.work").split(", ")
                      : undefined
                  }
                  onSelect={() => go(item.href)}
                >
                  <item.icon />
                  {t(`nav.items.${item.id}`)}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}
