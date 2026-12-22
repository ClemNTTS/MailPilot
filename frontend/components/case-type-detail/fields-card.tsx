"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";

import { useTranslations } from "use-intl";
import { FieldPicker } from "@/components/case-types/field-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { fieldTypeLabel } from "./labels";
import type { Field } from "./types";
import type { FieldEditor } from "./use-field-editor";

export function FieldsCard({
  id,
  editable,
  manage,
  fields,
  editor,
}: {
  id: string;
  editable: boolean;
  manage: boolean;
  fields: UseQueryResult<Field[]>;
  editor: FieldEditor;
}) {
  const t = useTranslations();
  const { pickSuggestion, addSuggestion, openField, move, remove } = editor;
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-4">
        <div>
          <CardTitle>{t("caseTypes.fields.title")}</CardTitle>
          <CardDescription>{t("caseTypes.fields.description")}</CardDescription>
        </div>
        {editable && (
          <div className="flex flex-wrap justify-end gap-2">
            <FieldPicker
              caseTypeId={id}
              onPick={pickSuggestion}
              busy={addSuggestion.isPending}
            />
            <Button onClick={() => openField()}>
              <Plus className="size-4" />
              {t("caseTypes.fields.add")}
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent>
        {fields.isPending ? (
          <Skeleton className="h-52 rounded-xl" />
        ) : fields.data?.length ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">
                    {t("caseTypes.fields.order")}
                  </TableHead>
                  <TableHead>{t("caseTypes.fields.field")}</TableHead>
                  <TableHead>{t("caseTypes.fields.type")}</TableHead>
                  <TableHead>{t("caseTypes.fields.checks")}</TableHead>
                  <TableHead className="text-right">
                    {t("common.actions")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fields.data.map((field, index) => (
                  <TableRow key={field.id}>
                    <TableCell>
                      {editable && (
                        <div className="flex gap-1">
                          <Button
                            aria-label={t("caseTypes.fields.moveUp", {
                              label: field.label,
                            })}
                            variant="ghost"
                            size="sm"
                            disabled={index === 0}
                            onClick={() => void move(index, -1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            aria-label={t("caseTypes.fields.moveDown", {
                              label: field.label,
                            })}
                            variant="ghost"
                            size="sm"
                            disabled={index === fields.data.length - 1}
                            onClick={() => void move(index, 1)}
                          >
                            <ArrowDown />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <p className="font-medium">{field.label}</p>
                      <p className="text-xs text-muted-foreground">
                        {field.key}
                      </p>
                    </TableCell>
                    <TableCell>{fieldTypeLabel(t, field.field_type)}</TableCell>
                    <TableCell className="space-x-1">
                      {field.required && (
                        <Badge variant="warning">{t("common.required")}</Badge>
                      )}
                      {!field.is_active && (
                        <Badge variant="secondary">
                          {t("common.inactive")}
                        </Badge>
                      )}
                      {Object.keys(field.validation_rules || {}).length > 0 && (
                        <Badge variant="outline">
                          {t("caseTypes.fields.rules")}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {editable ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            aria-label={t("caseTypes.fields.edit", {
                              label: field.label,
                            })}
                            variant="ghost"
                            size="sm"
                            onClick={() => openField(field)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            aria-label={t("caseTypes.fields.delete", {
                              label: field.label,
                            })}
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => void remove(field)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      ) : (
                        <p className="text-right text-xs text-muted-foreground">
                          {t("caseTypes.fields.readOnly")}
                        </p>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {editable
              ? t("caseTypes.fields.emptyEditable")
              : manage
                ? t("caseTypes.fields.emptyPublished")
                : t("caseTypes.fields.emptyReadOnly")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
