"use client";

import { Upload } from "lucide-react";
import { FormEvent } from "react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export function ProcedureUploadCard({
  upload,
  submit,
}: {
  upload: { isPending: boolean };
  submit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("procedures.upload.title")}</CardTitle>
        <CardDescription>{t("procedures.upload.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="procedure-name">
                {t("common.name")}
              </FieldLabel>
              <Input
                id="procedure-name"
                name="name"
                required
                placeholder={t("procedures.upload.namePlaceholder")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="procedure-description">
                {t("common.description")}
              </FieldLabel>
              <Textarea
                id="procedure-description"
                name="description"
                placeholder={t("procedures.upload.descriptionPlaceholder")}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="procedure-file">
                {t("procedures.upload.file")}
              </FieldLabel>
              <Input
                id="procedure-file"
                name="file"
                type="file"
                required
                accept=".pdf,.docx,.xlsx,.txt,.csv"
              />
            </Field>
            <Field orientation="horizontal">
              <Button disabled={upload.isPending}>
                <Upload data-icon="inline-start" />
                {upload.isPending
                  ? t("procedures.upload.pending")
                  : t("procedures.upload.submit")}
              </Button>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
