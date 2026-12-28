"use client";

import { useQuery } from "@tanstack/react-query";
import { ListPlus } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { api } from "@/app/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";

import {
  type FieldSuggestion,
  fieldTypeLabel,
  matchesSearch,
  originLabel,
  searchText,
} from "./field-suggestions";

export const fieldSuggestionsKey = (caseTypeId: string) => [
  "case-type-field-suggestions",
  caseTypeId,
];

/** Search-as-you-type over the fields the organization already defined elsewhere. */
export function FieldPicker({
  caseTypeId,
  onPick,
  busy,
}: {
  caseTypeId: string;
  /** Returns true to close the list (the field opens in the form), false to keep adding. */
  onPick: (suggestion: FieldSuggestion) => boolean;
  busy?: boolean;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const suggestions = useQuery({
    queryKey: fieldSuggestionsKey(caseTypeId),
    queryFn: () =>
      api.get("/api/v1/case-types/{case_type_id}/field-suggestions", {
        path: { case_type_id: caseTypeId },
      }),
    enabled: open,
  });
  const items = suggestions.data?.items ?? [];
  const groups: Array<[heading: string, items: FieldSuggestion[]]> = [
    [
      t("caseTypeEditor.picker.groupCaseTypes"),
      items.filter((item) => !item.from_template_only),
    ],
    [
      t("caseTypeEditor.picker.groupTemplates"),
      items.filter((item) => item.from_template_only),
    ],
  ];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <ListPlus data-icon="inline-start" />
          {t("caseTypeEditor.picker.trigger")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(30rem,calc(100vw-2rem))] p-0"
      >
        {suggestions.isPending ? (
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-8" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : suggestions.error ? (
          <Alert variant="destructive" className="m-2 w-auto">
            <AlertDescription>{suggestions.error.message}</AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t("caseTypeEditor.picker.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("caseTypeEditor.picker.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Command
            filter={(_value, search, keywords) =>
              matchesSearch((keywords ?? []).join(" "), search) ? 1 : 0
            }
          >
            <CommandInput
              aria-label={t("caseTypeEditor.picker.searchLabel")}
              placeholder={t("caseTypeEditor.picker.searchPlaceholder")}
            />
            <CommandList>
              <CommandEmpty>{t("caseTypeEditor.picker.noMatch")}</CommandEmpty>
              {groups.map(
                ([heading, group]) =>
                  group.length > 0 && (
                    <CommandGroup key={heading} heading={heading}>
                      {group.map((item, index) => (
                        <CommandItem
                          key={`${item.key}-${index}`}
                          // cmdk needs a unique value; the search reads the keywords.
                          value={`${item.key}-${index}`}
                          keywords={[searchText(t, item)]}
                          disabled={item.already_added || busy}
                          data-checked={item.already_added}
                          onSelect={() => {
                            if (onPick(item)) setOpen(false);
                          }}
                        >
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="font-medium">{item.label}</span>
                            <span className="text-xs text-muted-foreground">
                              {[
                                fieldTypeLabel(t, item.field_type),
                                item.required
                                  ? t("caseTypeEditor.picker.required")
                                  : undefined,
                                item.already_added
                                  ? t("caseTypeEditor.picker.alreadyAdded")
                                  : undefined,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {(item.origins ?? [])
                                .map((origin) => originLabel(t, origin))
                                .join(" · ")}
                            </span>
                          </div>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
              )}
            </CommandList>
          </Command>
        )}
      </PopoverContent>
    </Popover>
  );
}
