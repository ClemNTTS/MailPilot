"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";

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
        aria-label="Ouvrir la recherche globale"
      >
        <Search data-icon="inline-start" className="max-sm:mx-auto" />
        <span className="max-sm:hidden">Rechercher ou naviguer…</span>
        <kbd className="ml-auto rounded border bg-muted px-1.5 font-mono text-[10px] max-sm:hidden">
          Ctrl K
        </kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Rechercher ou naviguer"
        description="Ouvrez une page ou recherchez un dossier."
      >
        <CommandInput
          placeholder="Une page, une référence, un fournisseur…"
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          <CommandEmpty>Aucun résultat.</CommandEmpty>
          {search.length > 1 && can("cases.view") && (
            <CommandGroup heading="Dossiers">
              <CommandItem
                value={`rechercher dossiers ${search}`}
                onSelect={() =>
                  // A reference typed here may be a finished case: search them all.
                  go(`/cases?scope=all&q=${encodeURIComponent(search)}`)
                }
              >
                <Search />
                Rechercher « {search} » dans les dossiers
              </CommandItem>
            </CommandGroup>
          )}
          {visibleNavigation(can).map((group) => (
            <CommandGroup key={group.label} heading={group.label}>
              {group.items.map((item) => (
                <CommandItem
                  key={item.href}
                  value={item.label}
                  keywords={item.keywords}
                  onSelect={() => go(item.href)}
                >
                  <item.icon />
                  {item.label}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}
