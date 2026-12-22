"use client";

import { Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useTranslations } from "use-intl";

import {
  ALL,
  type Filters,
  groupOrder,
  riskLevels,
  type SavedView,
} from "@/components/cases-list/cases-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { groupFilter, groupLabel } from "@/lib/case-groups";
import { riskLabel } from "@/lib/case-labels";
import { statusKeys, statusLabel } from "@/lib/case-status";

export function CasesFilters({
  search,
  setSearch,
  filters,
  update,
  rangeFilters,
  activeFilters,
  reset,
  views,
  selectedView,
  applyView,
  canRemoveView,
  removeView,
}: {
  search: string;
  setSearch: (value: string) => void;
  filters: Filters;
  update: (patch: Partial<Filters>) => void;
  rangeFilters: number;
  activeFilters: number;
  reset: () => void;
  views: { data?: SavedView[] };
  selectedView: string;
  applyView: (id: string) => void;
  canRemoveView: boolean;
  removeView: { isPending: boolean; mutate: (id: string) => void };
}) {
  const t = useTranslations();

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <InputGroup className="w-full sm:w-80">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          aria-label={t("cases.list.search")}
          placeholder={t("cases.list.searchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </InputGroup>

      <Select
        value={filters.status || ALL}
        onValueChange={(value) =>
          update({ status: value === ALL ? "" : value })
        }
      >
        <SelectTrigger aria-label={t("common.status")} className="w-52">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={ALL}>{t("cases.list.allStatuses")}</SelectItem>
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>{t("cases.list.bySituation")}</SelectLabel>
            {groupOrder.map((group) => (
              <SelectItem key={group} value={groupFilter(group)}>
                {groupLabel(t, group)}
              </SelectItem>
            ))}
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectLabel>{t("cases.list.byStatus")}</SelectLabel>
            {statusKeys.map((value) => (
              <SelectItem key={value} value={value}>
                {statusLabel(t, value)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      <Select
        value={filters.risk_level || ALL}
        onValueChange={(value) =>
          update({ risk_level: value === ALL ? "" : value })
        }
      >
        <SelectTrigger aria-label={t("cases.list.risk")} className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={ALL}>{t("cases.list.allRisks")}</SelectItem>
            {riskLevels.map((value) => (
              <SelectItem key={value} value={value}>
                {riskLabel(t, value).label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline">
            <SlidersHorizontal data-icon="inline-start" />
            {t("cases.completeness")}
            {rangeFilters > 0 && (
              <Badge variant="secondary">{rangeFilters}</Badge>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="completeness-min">
                {t("cases.list.completenessMin")}
              </FieldLabel>
              <Input
                id="completeness-min"
                type="number"
                min="0"
                max="100"
                value={filters.completeness_min}
                onChange={(event) =>
                  update({ completeness_min: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="completeness-max">
                {t("cases.list.completenessMax")}
              </FieldLabel>
              <Input
                id="completeness-max"
                type="number"
                min="0"
                max="100"
                value={filters.completeness_max}
                onChange={(event) =>
                  update({ completeness_max: event.target.value })
                }
              />
            </Field>
          </FieldGroup>
        </PopoverContent>
      </Popover>

      {!filters.status && (
        <div className="flex h-9 items-center gap-2 px-1">
          <Switch
            id="show-finished"
            checked={filters.scope === ALL}
            onCheckedChange={(checked) => update({ scope: checked ? ALL : "" })}
          />
          <Label htmlFor="show-finished" className="font-normal">
            {t("cases.list.showFinished")}
          </Label>
        </div>
      )}

      {activeFilters > 0 && (
        <Button variant="ghost" onClick={reset}>
          <X data-icon="inline-start" />
          {t("cases.list.clearAll")}
        </Button>
      )}

      {views.data && views.data.length > 0 && (
        <div className="flex items-center gap-1 sm:ml-auto">
          <Select value={selectedView} onValueChange={applyView}>
            <SelectTrigger
              aria-label={t("cases.list.savedView")}
              className="w-52"
            >
              <SelectValue placeholder={t("cases.list.savedViews")} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {views.data.map((view) => (
                  <SelectItem key={view.id} value={view.id}>
                    {view.is_shared
                      ? t("cases.list.sharedView", { name: view.name })
                      : view.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {canRemoveView && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("cases.list.removeView")}
              disabled={!selectedView || removeView.isPending}
              onClick={() => selectedView && removeView.mutate(selectedView)}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
