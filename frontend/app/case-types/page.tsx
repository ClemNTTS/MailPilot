"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FileStack, Plus, Settings2 } from "lucide-react";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { z } from "zod";

import { api } from "../api";
import { PageHeader } from "@/components/page-header";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

type FormValues = { name: string; description: string };

export default function CaseTypesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const manage = useCan()("case_types.manage");
  const t = useTranslations();
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(3, t("caseTypes.list.dialog.nameTooShort")),
        description: z
          .string()
          .trim()
          .min(10, t("caseTypes.list.dialog.descriptionTooShort")),
      }),
    [t],
  );
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", description: "" },
  });
  const caseTypes = useQuery({
    queryKey: ["case-types"],
    queryFn: async () => (await api.get("/api/v1/case-types")).items,
  });
  const create = useMutation({
    mutationFn: (values: FormValues) =>
      api.post("/api/v1/case-types", { body: values }),
    onSuccess: async (item) => {
      await queryClient.invalidateQueries({ queryKey: ["case-types"] });
      router.push(`/case-types/${item.id}`);
    },
  });

  // The card opens the draft when there is one: its button says so.
  const openAction = (item: { status: string; version: number }) =>
    !manage
      ? t("caseTypes.list.view")
      : item.status === "draft"
        ? t("caseTypes.list.openDraft", { version: item.version })
        : t("caseTypes.list.openConfiguration");
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("caseTypes.eyebrow")}
        title={t("caseTypes.list.title")}
        description={
          manage
            ? t("caseTypes.list.description")
            : t("caseTypes.list.descriptionReadOnly")
        }
        actions={
          manage && (
            <Dialog>
              <DialogTrigger asChild>
                <Button>
                  <Plus className="size-4" />
                  {t("caseTypes.list.create")}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <form
                  onSubmit={form.handleSubmit((values) =>
                    create.mutate(values),
                  )}
                  className="space-y-5"
                >
                  <DialogHeader>
                    <DialogTitle>
                      {t("caseTypes.list.dialog.title")}
                    </DialogTitle>
                    <DialogDescription>
                      {t("caseTypes.list.dialog.description")}
                    </DialogDescription>
                  </DialogHeader>
                  {create.error && (
                    <Alert variant="destructive">
                      <AlertDescription>
                        {create.error.message}
                      </AlertDescription>
                    </Alert>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor="name">{t("common.name")}</Label>
                    <Input
                      id="name"
                      placeholder={t("caseTypes.list.dialog.namePlaceholder")}
                      {...form.register("name")}
                    />
                    {form.formState.errors.name && (
                      <p className="text-sm text-destructive">
                        {form.formState.errors.name.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="description">
                      {t("common.description")}
                    </Label>
                    <Textarea
                      id="description"
                      placeholder={t(
                        "caseTypes.list.dialog.descriptionPlaceholder",
                      )}
                      {...form.register("description")}
                    />
                    {form.formState.errors.description && (
                      <p className="text-sm text-destructive">
                        {form.formState.errors.description.message}
                      </p>
                    )}
                  </div>
                  <DialogFooter>
                    <Button type="submit" disabled={create.isPending}>
                      {create.isPending
                        ? t("caseTypes.list.dialog.creating")
                        : t("caseTypes.list.dialog.submit")}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          )
        }
      />

      {caseTypes.error && (
        <Alert variant="destructive">
          <AlertDescription>{caseTypes.error.message}</AlertDescription>
        </Alert>
      )}

      {caseTypes.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-52 rounded-2xl" />
          ))}
        </div>
      ) : caseTypes.data?.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {caseTypes.data.map((item) => (
            <Card
              key={item.id}
              className="group transition-all hover:-translate-y-0.5 hover:shadow-lg"
            >
              <CardHeader>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <FileStack className="size-5" />
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {item.active_version != null ? (
                      <Badge variant="success">
                        {t("caseTypes.list.inForce", {
                          version: item.active_version,
                        })}
                      </Badge>
                    ) : (
                      <Badge variant="outline">
                        {t("caseTypes.list.notInForce")}
                      </Badge>
                    )}
                    {item.status === "draft" && (
                      <Badge variant="secondary">
                        {t("caseTypes.list.versionDraft", {
                          version: item.version,
                        })}
                      </Badge>
                    )}
                  </div>
                </div>
                <CardTitle>{item.name}</CardTitle>
                <CardDescription className="line-clamp-3 min-h-[3.75rem]">
                  {item.description}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button
                  asChild
                  variant="outline"
                  className="w-full justify-between"
                >
                  <Link
                    href={`/case-types/${item.id}`}
                    aria-label={t("caseTypes.list.openLabel", {
                      action: openAction(item),
                      name: item.name,
                    })}
                  >
                    {openAction(item)}
                    <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-4 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-muted">
              <Settings2 className="size-6 text-muted-foreground" />
            </div>
            <div>
              <h2 className="font-semibold">
                {t("caseTypes.list.emptyTitle")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {manage
                  ? t("caseTypes.list.emptyDescription")
                  : t("caseTypes.list.emptyDescriptionReadOnly")}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
