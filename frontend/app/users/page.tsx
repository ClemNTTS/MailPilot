"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Shield, UserCheck, UserX } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { apiJson, apiList } from "../api";
import { PageHeader } from "@/components/page-header";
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
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type User = {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
};
const schema = z.object({
  full_name: z.string().trim().min(2),
  email: z.string().email(),
  password: z
    .string()
    .min(12, "Le mot de passe doit contenir au moins 12 caractères."),
  role: z.enum(["admin", "operator", "reviewer", "viewer"]),
});
type FormValues = z.infer<typeof schema>;
const roleLabels: Record<string, string> = {
  admin: "Administrateur",
  operator: "Opérateur",
  reviewer: "Relecteur",
  viewer: "Lecteur",
};

export default function UsersPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string>();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: "", email: "", password: "", role: "operator" },
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => apiList<User>("/api/v1/users"),
  });
  const create = useMutation({
    mutationFn: (values: FormValues) =>
      apiJson<User>("/api/v1/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(values),
      }),
    onSuccess: async () => {
      setOpen(false);
      form.reset();
      setMessage("Utilisateur créé.");
      await queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: Partial<User> }) =>
      apiJson<User>(`/api/v1/users/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      }),
    onSuccess: async () => {
      setMessage("Utilisateur mis à jour.");
      await queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });
  const error = users.error || create.error || update.error;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Utilisateurs et rôles"
        description="Accordez uniquement les permissions nécessaires à chaque membre de l’organisation."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus />
            Créer un compte
          </Button>
        }
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(roleLabels).map(([role, label]) => (
          <Card key={role}>
            <CardHeader className="pb-3">
              <CardDescription>{label}s</CardDescription>
              <CardTitle className="text-3xl">
                {users.data?.filter(
                  (user) => user.role === role && user.is_active,
                ).length ?? "—"}
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Comptes de l’organisation</CardTitle>
          <CardDescription>
            Les changements de rôle, statut et mot de passe sont audités.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {users.isPending ? (
            <Skeleton className="h-64 rounded-xl" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Utilisateur</TableHead>
                    <TableHead>Rôle</TableHead>
                    <TableHead>Statut</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.data?.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
                            <Shield />
                          </div>
                          <div>
                            <p className="font-medium">{user.full_name}</p>
                            <p className="text-xs text-muted-foreground">
                              {user.email}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <NativeSelect
                          value={user.role}
                          disabled={update.isPending}
                          onChange={(event) =>
                            update.mutate({
                              id: user.id,
                              changes: { role: event.target.value },
                            })
                          }
                        >
                          {Object.entries(roleLabels).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </NativeSelect>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={user.is_active ? "success" : "destructive"}
                        >
                          {user.is_active ? "Actif" : "Désactivé"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={update.isPending}
                          onClick={() =>
                            update.mutate({
                              id: user.id,
                              changes: { is_active: !user.is_active },
                            })
                          }
                        >
                          {user.is_active ? <UserX /> : <UserCheck />}
                          {user.is_active ? "Désactiver" : "Réactiver"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <form
            onSubmit={form.handleSubmit((values) => create.mutate(values))}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Créer un utilisateur</DialogTitle>
              <DialogDescription>
                Le compte sera immédiatement rattaché à votre organisation.
              </DialogDescription>
            </DialogHeader>
            {create.error && (
              <Alert variant="destructive">
                <AlertDescription>{create.error.message}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label>Nom complet</Label>
              <Input {...form.register("full_name")} />
            </div>
            <div className="space-y-2">
              <Label>Adresse e-mail</Label>
              <Input type="email" {...form.register("email")} />
            </div>
            <div className="space-y-2">
              <Label>Mot de passe initial</Label>
              <Input type="password" {...form.register("password")} />
              {form.formState.errors.password && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.password.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Rôle</Label>
              <NativeSelect {...form.register("role")}>
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <DialogFooter>
              <Button disabled={create.isPending}>Créer le compte</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
