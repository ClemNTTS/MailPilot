"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Shield, UserCheck, UserX } from "lucide-react";
import { useMemo, useState } from "react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { rolesKey, type RolesResponse } from "@/components/users/roles";
import { RolesPanel, type RoleEditor } from "@/components/users/roles-panel";
import { withinReach } from "@/lib/permissions";

type User = {
  id: string;
  email: string;
  full_name: string;
  /** Key of the role; `role_name` is what people read. */
  role: string;
  role_name: string;
  is_active: boolean;
};
const schema = z.object({
  full_name: z.string().trim().min(2),
  email: z.string().email(),
  password: z
    .string()
    .min(12, "Le mot de passe doit contenir au moins 12 caractères."),
  role: z.string().min(1, "Choisissez un rôle."),
});
type FormValues = z.infer<typeof schema>;

export default function UsersPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("users");
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<RoleEditor | null>(null);
  const [message, setMessage] = useState<string>();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: "", email: "", password: "", role: "operator" },
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => apiList<User>("/api/v1/users"),
  });
  const roles = useQuery({
    queryKey: rolesKey,
    queryFn: () => apiJson<RolesResponse>("/api/v1/roles"),
  });
  const grantable = useMemo(
    () => new Set(roles.data?.grantable ?? []),
    [roles.data?.grantable],
  );
  // A role holding a right the user lacks can be neither given nor taken away by them.
  const reachable = (roleKey: string) => {
    const role = roles.data?.items.find((item) => item.key === roleKey);
    return role ? withinReach(role.permissions, grantable) : false;
  };
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["users"] }),
      queryClient.invalidateQueries({ queryKey: rolesKey }),
      // The signed-in account may be the one that just changed.
      queryClient.invalidateQueries({ queryKey: ["session"] }),
    ]);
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
      await invalidate();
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
      await invalidate();
    },
  });
  const error = users.error || roles.error || update.error;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Administration"
        title="Utilisateurs et rôles"
        description="Donnez à chaque membre de l’organisation le rôle qui correspond à son travail, sans plus."
        actions={
          tab === "roles" ? (
            <Button
              disabled={!roles.data}
              onClick={() => setEditor({ mode: "create" })}
            >
              <Plus />
              Créer un rôle
            </Button>
          ) : (
            <Button
              onClick={() => {
                create.reset();
                setOpen(true);
              }}
            >
              <Plus />
              Créer un compte
            </Button>
          )
        }
      />
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
        <TabsList>
          <TabsTrigger value="users">Comptes</TabsTrigger>
          <TabsTrigger value="roles">Rôles</TabsTrigger>
        </TabsList>
        <TabsContent value="users">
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
                      {users.data?.map((user) => {
                        const editable = reachable(user.role);
                        const known = roles.data?.items.some(
                          (item) => item.key === user.role,
                        );
                        return (
                          <TableRow key={user.id}>
                            <TableCell>
                              <div className="flex items-center gap-3">
                                <div className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary">
                                  <Shield />
                                </div>
                                <div>
                                  <p className="font-medium">
                                    {user.full_name}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {user.email}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell>
                              {editable ? (
                                <NativeSelect
                                  aria-label={`Rôle de ${user.full_name}`}
                                  value={user.role}
                                  disabled={update.isPending}
                                  onChange={(event) =>
                                    update.mutate({
                                      id: user.id,
                                      changes: { role: event.target.value },
                                    })
                                  }
                                >
                                  {!known && (
                                    <option value={user.role}>
                                      {user.role_name || "Rôle inconnu"}
                                    </option>
                                  )}
                                  {roles.data?.items.map((role) => (
                                    <option
                                      key={role.key}
                                      value={role.key}
                                      disabled={
                                        role.key !== user.role &&
                                        !withinReach(
                                          role.permissions,
                                          grantable,
                                        )
                                      }
                                    >
                                      {role.name}
                                    </option>
                                  ))}
                                </NativeSelect>
                              ) : (
                                // Still loading, or an account placed above the reader.
                                <span>{user.role_name || "—"}</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  user.is_active ? "success" : "destructive"
                                }
                              >
                                {user.is_active ? "Actif" : "Désactivé"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              {editable && (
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
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="roles">
          <RolesPanel
            roles={roles.data}
            loading={roles.isPending}
            editor={editor}
            onEditorChange={setEditor}
            onChanged={setMessage}
          />
        </TabsContent>
      </Tabs>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <form
            onSubmit={form.handleSubmit((values) => create.mutate(values))}
            className="flex flex-col gap-4"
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
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-name">Nom complet</Label>
              <Input id="user-name" {...form.register("full_name")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-email">Adresse e-mail</Label>
              <Input id="user-email" type="email" {...form.register("email")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-password">Mot de passe initial</Label>
              <Input
                id="user-password"
                type="password"
                {...form.register("password")}
              />
              {form.formState.errors.password && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.password.message}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-role">Rôle</Label>
              <NativeSelect id="user-role" {...form.register("role")}>
                {roles.data?.items.map((role) => (
                  <option
                    key={role.key}
                    value={role.key}
                    disabled={!withinReach(role.permissions, grantable)}
                  >
                    {role.name}
                  </option>
                ))}
              </NativeSelect>
              {form.formState.errors.role && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.role.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button disabled={create.isPending || !roles.data}>
                Créer le compte
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
