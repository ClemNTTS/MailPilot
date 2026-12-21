"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, FileStack, Plus, Settings2 } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { apiJson, apiList } from "../api";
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

type CaseType = {
  id: string;
  name: string;
  description: string;
  version: number;
  status: "draft" | "published";
  is_active: boolean;
};

const schema = z.object({
  name: z.string().trim().min(3, "Saisissez un nom d’au moins 3 caractères."),
  description: z
    .string()
    .trim()
    .min(10, "Décrivez brièvement le processus métier."),
});
type FormValues = z.infer<typeof schema>;

export default function CaseTypesPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const manage = useCan()("case_types.manage");
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", description: "" },
  });
  const caseTypes = useQuery({
    queryKey: ["case-types"],
    queryFn: () => apiList<CaseType>("/api/v1/case-types"),
  });
  const create = useMutation({
    mutationFn: (values: FormValues) =>
      apiJson<CaseType>("/api/v1/case-types", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      }),
    onSuccess: async (item) => {
      await queryClient.invalidateQueries({ queryKey: ["case-types"] });
      router.push(`/case-types/${item.id}`);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Configuration métier"
        title="Types de dossier"
        description={
          manage
            ? "Définissez les données attendues, les règles de contrôle et les versions utilisées par vos dossiers."
            : "Les données attendues et les règles de contrôle utilisées par vos dossiers."
        }
        actions={
          manage && (
            <Dialog>
              <DialogTrigger asChild>
                <Button>
                  <Plus className="size-4" />
                  Créer un type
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
                    <DialogTitle>Nouveau type de dossier</DialogTitle>
                    <DialogDescription>
                      Il sera créé en brouillon. Vous pourrez ajouter ses champs
                      et le tester avant publication.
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
                    <Label htmlFor="name">Nom</Label>
                    <Input
                      id="name"
                      placeholder="Ex. Onboarding fournisseur"
                      {...form.register("name")}
                    />
                    {form.formState.errors.name && (
                      <p className="text-sm text-destructive">
                        {form.formState.errors.name.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="description">Description</Label>
                    <Textarea
                      id="description"
                      placeholder="Décrivez le dossier et les informations que la plateforme doit collecter."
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
                      {create.isPending ? "Création…" : "Créer et configurer"}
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
                  <Badge
                    variant={
                      item.status === "published" ? "default" : "secondary"
                    }
                  >
                    v{item.version} ·{" "}
                    {item.status === "published" ? "Publié" : "Brouillon"}
                  </Badge>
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
                  <Link href={`/case-types/${item.id}`}>
                    {manage ? "Ouvrir la configuration" : "Consulter"}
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
              <h2 className="font-semibold">Aucun type de dossier</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {manage
                  ? "Créez votre premier processus pour définir les informations attendues."
                  : "Aucun type de dossier n’a encore été défini."}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
