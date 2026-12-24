"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Plus, Search, UserCheck, UserX } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslations } from "use-intl";
import { z } from "zod";

import { api } from "../api";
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  type AccountFilter,
  filterAccounts,
  noFilter,
} from "@/components/users/accounts";
import { RoleAbilities, RoleIcon } from "@/components/users/role-abilities";
import { roleName, rolesKey } from "@/components/users/roles";
import { RolesPanel, type RoleEditor } from "@/components/users/roles-panel";
import type { components } from "@/lib/api-schema";
import type { T } from "@/lib/i18n";
import { withinReach } from "@/lib/permissions";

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
  const [filter, setFilter] = useState<AccountFilter>(noFilter);
  const search = useRef<HTMLInputElement>(null);
  // The link that clears the filters goes away with them: the keyboard returns to the search.
  const clearFilters = () => {
    setFilter(noFilter);
    search.current?.focus();
  };
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get("/api/v1/users", { query: { page_size: 100 } }),
  });
  const accounts = users.data?.items ?? [];
  const shown = filterAccounts(accounts, filter);
  const filtered =
    filter.query.trim() !== "" || filter.role !== "" || filter.state !== "all";

  const roles = useQuery({
    queryKey: rolesKey,
    queryFn: () => api.get("/api/v1/roles"),
  });
  const roleOf = (key: string) =>
    roles.data?.items.find((item) => item.key === key);
  const pickedRole = roleOf(form.watch("role"));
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
      api.post("/api/v1/users", { body: values }),
    onSuccess: async () => {
      setOpen(false);
      form.reset();
      setMessage(t("users.created"));
      await invalidate();
    },
  });
  const update = useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string;
      changes: components["schemas"]["UserUpdate"];
    }) =>
      api.patch("/api/v1/users/{user_id}", {
        path: { user_id: id },
        body: changes,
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
              <div className="mb-4 flex flex-col gap-3">
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                  <div className="relative lg:min-w-56 lg:flex-1">
                    <Search
                      aria-hidden
                      className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      ref={search}
                      type="search"
                      className="pl-8"
                      aria-label={t("users.filters.search")}
                      placeholder={t("users.filters.searchPlaceholder")}
                      value={filter.query}
                      onChange={(event) =>
                        setFilter({ ...filter, query: event.target.value })
                      }
                    />
                  </div>
                  <NativeSelect
                    className="h-8"
                    aria-label={t("users.filters.role")}
                    value={filter.role}
                    onChange={(event) =>
                      setFilter({ ...filter, role: event.target.value })
                    }
                  >
                    <option value="">{t("users.filters.allRoles")}</option>
                    {roles.data?.items.map((role) => (
                      <option key={role.key} value={role.key}>
                        {roleName(t, role.key, role.name)}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    className="h-8"
                    aria-label={t("users.filters.state")}
                    value={filter.state}
                    onChange={(event) =>
                      setFilter({
                        ...filter,
                        state: event.target.value as AccountFilter["state"],
                      })
                    }
                  >
                    <option value="all">{t("users.filters.allStates")}</option>
                    <option value="active">{t("users.filters.active")}</option>
                    <option value="disabled">
                      {t("users.filters.disabled")}
                    </option>
                  </NativeSelect>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <p role="status">
                    {users.data &&
                      t("users.filters.count", {
                        shown: shown.length,
                        total: accounts.length,
                      })}
                  </p>
                  {filtered && (
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto p-0"
                      onClick={clearFilters}
                    >
                      {t("users.filters.reset")}
                    </Button>
                  )}
                </div>
                {users.data && users.data.total > accounts.length && (
                  <p className="text-sm text-muted-foreground">
                    {t("users.filters.truncated", {
                      loaded: accounts.length,
                      total: users.data.total,
                    })}
                  </p>
                )}
              </div>
              {users.isPending ? (
                <Skeleton className="h-64 rounded-xl" />
              ) : shown.length === 0 && filtered ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                  <p>{t("users.filters.empty")}</p>
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    {t("users.filters.reset")}
                  </Button>
                </div>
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
                      {shown.map((user) => {
                        const editable = reachable(user.role);
                        const role = roleOf(user.role);
                        const shownRoleName =
                          roleName(t, user.role, user.role_name ?? "") ||
                          t("users.list.unknownRole");
                        const known = roles.data?.items.some(
                          (item) => item.key === user.role,
                        );
                        return (
                          <TableRow key={user.id}>
                            <TableCell>
                              <div className="flex items-center gap-3">
                                <div
                                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
                                  title={shownRoleName}
                                >
                                  <RoleIcon
                                    roleKey={user.role}
                                    className="size-4"
                                  />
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
                              <div className="flex min-w-44 items-center gap-1.5">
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
                                  <span>{shownRoleName}</span>
                                )}
                                {role && roles.data && (
                                  <Popover>
                                    <PopoverTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t("users.abilities.of", {
                                          name: shownRoleName,
                                        })}
                                      >
                                        <Info />
                                      </Button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                      align="start"
                                      collisionPadding={8}
                                      aria-label={t("users.abilities.of", {
                                        name: shownRoleName,
                                      })}
                                      className="max-h-96 w-[min(20rem,calc(100vw-1rem))] overflow-y-auto"
                                    >
                                      <p className="mb-2 flex items-center gap-2 font-medium">
                                        <RoleIcon
                                          roleKey={role.key}
                                          className="size-4"
                                        />
                                        {shownRoleName}
                                      </p>
                                      <RoleAbilities
                                        role={role}
                                        catalogue={roles.data.permissions}
                                      />
                                    </PopoverContent>
                                  </Popover>
                                )}
                              </div>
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
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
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
              {pickedRole && roles.data && (
                <div
                  role="region"
                  aria-live="polite"
                  aria-label={t("users.abilities.title", {
                    name: roleName(t, pickedRole.key, pickedRole.name),
                  })}
                  className="rounded-lg border bg-muted/30 p-3"
                >
                  <p className="mb-2 flex items-center gap-2 text-sm font-medium">
                    <RoleIcon roleKey={pickedRole.key} className="size-4" />
                    {t("users.abilities.title", {
                      name: roleName(t, pickedRole.key, pickedRole.name),
                    })}
                  </p>
                  <RoleAbilities
                    role={pickedRole}
                    catalogue={roles.data.permissions}
                  />
                </div>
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
