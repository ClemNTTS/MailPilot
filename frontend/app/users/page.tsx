"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Shield, UserCheck, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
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
import {
  roleName,
  rolesKey,
  type RolesResponse,
} from "@/components/users/roles";
import { RolesPanel, type RoleEditor } from "@/components/users/roles-panel";
import type { T } from "@/lib/i18n";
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
const formSchema = (t: T) =>
  z.object({
    full_name: z.string().trim().min(2),
    email: z.string().email(),
    password: z.string().min(12, t("users.form.passwordTooShort")),
    role: z.string().min(1, t("users.form.roleRequired")),
  });
type FormValues = z.infer<ReturnType<typeof formSchema>>;

export default function UsersPage() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("users");
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<RoleEditor | null>(null);
  const [message, setMessage] = useState<string>();
  const schema = useMemo(() => formSchema(t), [t]);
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
      setMessage(t("users.created"));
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
      setMessage(t("users.updated"));
      await invalidate();
    },
  });
  const error = users.error || roles.error || update.error;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={t("nav.groups.administration")}
        title={t("users.title")}
        description={t("users.description")}
        actions={
          tab === "roles" ? (
            <Button
              disabled={!roles.data}
              onClick={() => setEditor({ mode: "create" })}
            >
              <Plus />
              {t("users.createRole")}
            </Button>
          ) : (
            <Button
              onClick={() => {
                create.reset();
                setOpen(true);
              }}
            >
              <Plus />
              {t("users.createAccount")}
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
          <TabsTrigger value="users">{t("users.tabs.accounts")}</TabsTrigger>
          <TabsTrigger value="roles">{t("users.tabs.roles")}</TabsTrigger>
        </TabsList>
        <TabsContent value="users">
          <Card>
            <CardHeader>
              <CardTitle>{t("users.list.title")}</CardTitle>
              <CardDescription>{t("users.list.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              {users.isPending ? (
                <Skeleton className="h-64 rounded-xl" />
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("users.list.user")}</TableHead>
                        <TableHead>{t("users.list.role")}</TableHead>
                        <TableHead>{t("common.status")}</TableHead>
                        <TableHead className="text-right">
                          {t("common.actions")}
                        </TableHead>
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
                                  aria-label={t("users.list.roleOf", {
                                    name: user.full_name,
                                  })}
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
                                      {user.role_name ||
                                        t("users.list.unknownRole")}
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
                                      {roleName(t, role.key, role.name)}
                                    </option>
                                  ))}
                                </NativeSelect>
                              ) : (
                                // Still loading, or an account placed above the reader.
                                <span>
                                  {roleName(t, user.role, user.role_name) ||
                                    "—"}
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  user.is_active ? "success" : "destructive"
                                }
                              >
                                {user.is_active
                                  ? t("common.active")
                                  : t("users.list.disabled")}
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
                                  {user.is_active
                                    ? t("users.list.disable")
                                    : t("users.list.enable")}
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
              <DialogTitle>{t("users.form.title")}</DialogTitle>
              <DialogDescription>
                {t("users.form.description")}
              </DialogDescription>
            </DialogHeader>
            {create.error && (
              <Alert variant="destructive">
                <AlertDescription>{create.error.message}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-name">{t("users.form.fullName")}</Label>
              <Input id="user-name" {...form.register("full_name")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-email">{t("users.form.email")}</Label>
              <Input id="user-email" type="email" {...form.register("email")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-password">{t("users.form.password")}</Label>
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
              <Label htmlFor="user-role">{t("users.form.role")}</Label>
              <NativeSelect id="user-role" {...form.register("role")}>
                {roles.data?.items.map((role) => (
                  <option
                    key={role.key}
                    value={role.key}
                    disabled={!withinReach(role.permissions, grantable)}
                  >
                    {roleName(t, role.key, role.name)}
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
                {t("users.form.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
