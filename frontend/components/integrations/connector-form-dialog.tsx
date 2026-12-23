"use client";

import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { type Dispatch, FormEvent, type SetStateAction } from "react";
import { useTranslations } from "use-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { NativeSelect } from "@/components/ui/select-native";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import {
  type Choice,
  choicesFor,
  coversOneOf,
  randomSecret,
} from "./connector-utils";
import type { Connector, FormState, Options, PayloadKind } from "./types";

type Props = {
  editing: Connector | "new" | undefined;
  setEditing: Dispatch<SetStateAction<Connector | "new" | undefined>>;
  current: Connector | undefined;
  form: FormState;
  setForm: Dispatch<SetStateAction<FormState>>;
  initial: FormState;
  options: UseQueryResult<Options>;
  limit: number;
  save: UseMutationResult<Connector, Error, void>;
};

export function ConnectorFormDialog({
  editing,
  setEditing,
  current,
  form,
  setForm,
  initial,
  options,
  limit,
  save,
}: Props) {
  const t = useTranslations();

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate();
  }
  const picked = (choice: Choice) =>
    choice.events.every((key) => form.event_types.includes(key));
  function flip(choice: Choice) {
    const others = form.event_types.filter(
      (item) => !choice.events.includes(item),
    );
    setForm({
      ...form,
      event_types: picked(choice) ? others : [...others, ...choice.events],
    });
  }
  const choices = choicesFor(initial.event_types);
  const incomplete =
    form.event_types.length === 0 ||
    (form.payload_kind === "document" && !form.template_id);

  return (
    <Dialog
      open={Boolean(editing)}
      onOpenChange={(open) => !open && setEditing(undefined)}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {current
                ? t("integrations.form.editTitle", { name: current.name })
                : t("integrations.new")}
            </DialogTitle>
            <DialogDescription>
              {t("integrations.form.description")}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="connector-name">
                {t("common.name")}
              </FieldLabel>
              <Input
                id="connector-name"
                required
                minLength={2}
                maxLength={200}
                placeholder={t("integrations.form.namePlaceholder")}
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="connector-url">
                {t("integrations.form.url")}
              </FieldLabel>
              <Input
                id="connector-url"
                type="url"
                required
                placeholder={t("integrations.form.urlPlaceholder")}
                value={form.endpoint_url}
                onChange={(event) =>
                  setForm({ ...form, endpoint_url: event.target.value })
                }
              />
              <FieldDescription>
                {t("integrations.form.urlHint")}
              </FieldDescription>
            </Field>
            <FieldSet>
              <FieldLegend variant="label">
                {t("integrations.form.when")}
              </FieldLegend>
              <FieldGroup className="gap-3">
                {choices.map((choice) => (
                  <Field key={choice.id} orientation="horizontal">
                    <Checkbox
                      id={`event-${choice.id}`}
                      checked={picked(choice)}
                      onCheckedChange={() => flip(choice)}
                    />
                    <FieldContent>
                      <FieldLabel htmlFor={`event-${choice.id}`}>
                        {t(`integrations.events.${choice.text}.when`)}
                      </FieldLabel>
                      <FieldDescription>
                        {t(`integrations.events.${choice.text}.detail`)}
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                ))}
              </FieldGroup>
              {coversOneOf(form.event_types) && (
                <FieldDescription>
                  {t("integrations.form.partial")}
                </FieldDescription>
              )}
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="connector-case-type">
                {t("integrations.form.caseType")}
              </FieldLabel>
              <NativeSelect
                id="connector-case-type"
                value={form.case_type_id}
                onChange={(event) =>
                  setForm({ ...form, case_type_id: event.target.value })
                }
              >
                <option value="">
                  {current?.case_type && !initial.case_type_id
                    ? current.case_type.name
                      ? t("integrations.form.currentTypeKept", {
                          name: current.case_type.name,
                        })
                      : t("integrations.form.currentTypeKeptDeleted")
                    : t("integrations.form.allTypes")}
                </option>
                {options.data?.case_types.map((item) => (
                  <option key={item.id} value={item.id}>
                    {t("integrations.list.onlyType", { name: item.name })}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <FieldSet>
              <FieldLegend variant="label">
                {t("integrations.form.what")}
              </FieldLegend>
              <Tabs
                value={form.payload_kind}
                onValueChange={(value) =>
                  setForm({ ...form, payload_kind: value as PayloadKind })
                }
              >
                <TabsList>
                  <TabsTrigger value="case">
                    {t("integrations.form.caseTab")}
                  </TabsTrigger>
                  <TabsTrigger value="document">
                    {t("integrations.form.documentTab")}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="case">
                  <p className="text-sm text-muted-foreground">
                    {t("integrations.form.caseHint")}
                  </p>
                </TabsContent>
                <TabsContent value="document">
                  <Field>
                    <FieldLabel htmlFor="connector-template">
                      {t("integrations.form.template")}
                    </FieldLabel>
                    <NativeSelect
                      id="connector-template"
                      required={form.payload_kind === "document"}
                      value={form.template_id}
                      onChange={(event) =>
                        setForm({ ...form, template_id: event.target.value })
                      }
                    >
                      <option value="">
                        {t("integrations.form.chooseTemplate")}
                      </option>
                      {options.data?.templates.map((item) => (
                        <option key={item.id} value={item.id}>
                          {t("integrations.form.templateOption", {
                            name: item.name,
                            fileType: item.file_type,
                            version: String(item.version),
                          })}
                        </option>
                      ))}
                    </NativeSelect>
                    <FieldDescription>
                      {options.data && !options.data.templates.length
                        ? t("integrations.form.noTemplate")
                        : t("integrations.form.templateHint", {
                            limit: String(limit),
                          })}
                    </FieldDescription>
                  </Field>
                </TabsContent>
              </Tabs>
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="connector-secret">
                {t("integrations.form.secret")}
              </FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id="connector-secret"
                  type={form.secret_visible ? "text" : "password"}
                  autoComplete="off"
                  minLength={16}
                  placeholder={
                    current?.has_secret
                      ? t("integrations.form.secretKeep")
                      : t("integrations.form.secretMin")
                  }
                  value={form.secret}
                  onChange={(event) =>
                    setForm({ ...form, secret: event.target.value })
                  }
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    onClick={() =>
                      setForm({
                        ...form,
                        secret: randomSecret(),
                        secret_visible: true,
                        remove_secret: false,
                      })
                    }
                  >
                    <KeyRound data-icon="inline-start" />
                    {t("integrations.form.generate")}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
              <FieldDescription>
                {form.secret_visible && form.secret
                  ? t("integrations.form.secretHintShown")
                  : t("integrations.form.secretHint")}
              </FieldDescription>
            </Field>
            {current?.has_secret && !form.secret && (
              <Field orientation="horizontal">
                <Checkbox
                  id="connector-remove-secret"
                  checked={form.remove_secret}
                  onCheckedChange={(checked) =>
                    setForm({ ...form, remove_secret: checked === true })
                  }
                />
                <FieldLabel htmlFor="connector-remove-secret">
                  {t("integrations.form.removeSecret")}
                </FieldLabel>
              </Field>
            )}
          </FieldGroup>
          {save.isError && (
            <Alert variant="destructive">
              <AlertDescription>{save.error.message}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button disabled={save.isPending || incomplete}>
              {save.isPending && <Spinner data-icon="inline-start" />}
              {current ? t("common.save") : t("integrations.form.createSubmit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
