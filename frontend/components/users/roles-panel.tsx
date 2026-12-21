"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Eye, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { apiJson } from "@/app/api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  groupPermissions,
  groupState,
  toggleGroup,
  withinReach,
} from "@/lib/permissions";

import { rolesKey, type Role, type RolesResponse } from "./roles";

/** What the dialog shows: a new role (maybe copied from another), or an existing one. */
export type RoleEditor =
  { mode: "create"; from?: Role } | { mode: "open"; role: Role };

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Donnez un nom d’au moins 2 caractères.")
    .max(80, "Le nom ne peut pas dépasser 80 caractères."),
  description: z
    .string()
    .trim()
    .max(300, "La description ne peut pas dépasser 300 caractères."),
});
type FormValues = z.infer<typeof schema>;

function accounts(count: number): string {
  if (count === 0) return "Aucun compte";
  return count === 1 ? "1 compte" : `${count} comptes`;
}

export function RolesPanel({
  roles,
  loading,
  editor,
  onEditorChange,
  onChanged,
}: {
  roles?: RolesResponse;
  loading: boolean;
  editor: RoleEditor | null;
  onEditorChange: (editor: RoleEditor | null) => void;
  /** Called with a sentence to show once a role was created, changed or deleted. */
  onChanged: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<Role>();
  const grantable = useMemo(
    () => new Set(roles?.grantable ?? []),
    [roles?.grantable],
  );
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: rolesKey }),
      queryClient.invalidateQueries({ queryKey: ["users"] }),
      // The signed-in account may carry the role that just changed.
      queryClient.invalidateQueries({ queryKey: ["session"] }),
    ]);
  const remove = useMutation({
    mutationFn: (role: Role) =>
      apiJson<void>(`/api/v1/roles/${role.id}`, { method: "DELETE" }),
    onSuccess: async (_, role) => {
      setDeleting(undefined);
      onChanged(`Rôle « ${role.name} » supprimé.`);
      await invalidate();
    },
  });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Rôles de l’organisation</CardTitle>
          <CardDescription>
            Un rôle dit ce qu’un compte peut voir et faire. Quatre rôles sont
            fournis ; créez les vôtres pour les adapter.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-64 rounded-xl" />
          ) : roles?.items.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Rôle</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Comptes</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {roles.items.map((role) => {
                    const locked =
                      role.system || !withinReach(role.permissions, grantable);
                    return (
                      <TableRow key={role.id}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{role.name}</span>
                            {role.system && (
                              <Badge variant="secondary">Fourni</Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-md whitespace-normal text-muted-foreground">
                          {role.description || "—"}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {accounts(role.users)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`${locked ? "Voir" : "Modifier"} le rôle ${role.name}`}
                              onClick={() =>
                                onEditorChange({ mode: "open", role })
                              }
                            >
                              {locked ? (
                                <Eye data-icon="inline-start" />
                              ) : (
                                <Pencil data-icon="inline-start" />
                              )}
                              {locked ? "Voir" : "Modifier"}
                            </Button>
                            {!locked && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive"
                                aria-label={`Supprimer le rôle ${role.name}`}
                                onClick={() => {
                                  remove.reset();
                                  setDeleting(role);
                                }}
                              >
                                <Trash2 />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ShieldCheck />
                </EmptyMedia>
                <EmptyTitle>Aucun rôle à afficher</EmptyTitle>
                <EmptyDescription>
                  La liste des rôles n’a pas pu être chargée.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(editor)}
        onOpenChange={(open) => !open && onEditorChange(null)}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
          {editor && roles && (
            <RoleForm
              // A new form each time: its values come from the role being opened.
              key={
                editor.mode === "open"
                  ? editor.role.id
                  : `new-${editor.from?.id ?? ""}`
              }
              editor={editor}
              roles={roles}
              grantable={grantable}
              onDuplicate={(role) =>
                onEditorChange({ mode: "create", from: role })
              }
              onSaved={async (message) => {
                onEditorChange(null);
                onChanged(message);
                await invalidate();
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Supprimer le rôle « {deleting?.name} » ?
            </AlertDialogTitle>
            <AlertDialogDescription>
              La suppression est définitive. Un rôle encore porté par un compte
              ne peut pas être supprimé : donnez d’abord un autre rôle à ces
              comptes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.error && (
            <Alert variant="destructive">
              <AlertDescription>{remove.error.message}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting)}
            >
              <Trash2 data-icon="inline-start" />
              Supprimer le rôle
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RoleForm({
  editor,
  roles,
  grantable,
  onDuplicate,
  onSaved,
}: {
  editor: RoleEditor;
  roles: RolesResponse;
  grantable: ReadonlySet<string>;
  onDuplicate: (role: Role) => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const existing = editor.mode === "open" ? editor.role : undefined;
  const source =
    existing ?? (editor.mode === "create" ? editor.from : undefined);
  const system = existing?.system === true;
  // A role holding a right the user lacks cannot be changed by them, even to reduce it.
  const beyond = Boolean(
    existing && !system && !withinReach(existing.permissions, grantable),
  );
  const readOnly = system || beyond;
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: existing
        ? existing.name
        : editor.mode === "create" && editor.from
          ? `${editor.from.name} (copie)`
          : "",
      description: source?.description ?? "",
    },
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        // A copy only keeps what the user may hand out.
        (source?.permissions ?? []).filter(
          (key) => existing || grantable.has(key),
        ),
      ),
  );
  const groups = useMemo(
    () => groupPermissions(roles.permissions),
    [roles.permissions],
  );
  const dropped =
    editor.mode === "create" && editor.from
      ? editor.from.permissions.filter((key) => !grantable.has(key)).length
      : 0;
  const save = useMutation({
    mutationFn: (values: FormValues) =>
      apiJson<Role>(
        existing ? `/api/v1/roles/${existing.id}` : "/api/v1/roles",
        {
          method: existing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...values,
            // Sent in the order of the catalogue.
            permissions: roles.permissions
              .map((entry) => entry.key)
              .filter((key) => selected.has(key)),
          }),
        },
      ),
    onSuccess: (role) =>
      onSaved(
        existing
          ? `Rôle « ${role.name} » mis à jour.`
          : `Rôle « ${role.name} » créé. Vous pouvez maintenant le donner à un compte.`,
      ),
  });

  function toggle(key: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={form.handleSubmit((values) => save.mutate(values))}
    >
      <DialogHeader className="pr-8">
        <DialogTitle>
          {!existing
            ? "Créer un rôle"
            : readOnly
              ? `Rôle « ${existing.name} »`
              : "Modifier le rôle"}
        </DialogTitle>
        <DialogDescription>
          {readOnly
            ? "Ce que ce rôle permet de voir et de faire."
            : "Cochez ce que les comptes portant ce rôle pourront voir et faire."}
        </DialogDescription>
      </DialogHeader>
      {system && (
        <Alert>
          <ShieldCheck />
          <AlertDescription>
            Ce rôle est fourni avec l’application : il n’est pas modifiable.
            Créez un rôle pour l’adapter.
          </AlertDescription>
        </Alert>
      )}
      {beyond && (
        <Alert>
          <ShieldCheck />
          <AlertDescription>
            Ce rôle donne des droits que vous n’avez pas : vous ne pouvez pas le
            modifier.
          </AlertDescription>
        </Alert>
      )}
      {dropped > 0 && (
        <Alert>
          <AlertDescription>
            {dropped === 1
              ? "Un droit du rôle d’origine n’a pas été repris"
              : `${dropped} droits du rôle d’origine n’ont pas été repris`}{" "}
            : vous ne pouvez pas accorder un droit que vous n’avez pas.
          </AlertDescription>
        </Alert>
      )}
      {save.error && (
        <Alert variant="destructive">
          <AlertDescription>{save.error.message}</AlertDescription>
        </Alert>
      )}
      <FieldGroup>
        <Field data-invalid={Boolean(form.formState.errors.name)}>
          <FieldLabel htmlFor="role-name">Nom</FieldLabel>
          <Input
            id="role-name"
            placeholder="Ex. Comptable"
            disabled={readOnly}
            aria-invalid={Boolean(form.formState.errors.name)}
            {...form.register("name")}
          />
          <FieldError errors={[form.formState.errors.name]} />
        </Field>
        <Field data-invalid={Boolean(form.formState.errors.description)}>
          <FieldLabel htmlFor="role-description">Description</FieldLabel>
          <Textarea
            id="role-description"
            placeholder="À qui ce rôle est destiné"
            disabled={readOnly}
            aria-invalid={Boolean(form.formState.errors.description)}
            {...form.register("description")}
          />
          <FieldError errors={[form.formState.errors.description]} />
        </Field>
      </FieldGroup>
      <div className="flex flex-col gap-4">
        {groups.map(({ group, items }, index) => {
          const keys = items.map((item) => item.key);
          const allId = `role-group-${index}`;
          return (
            <div
              key={group}
              role="group"
              aria-labelledby={`${allId}-title`}
              className="flex flex-col gap-4 rounded-xl border p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldTitle id={`${allId}-title`}>{group}</FieldTitle>
                {!readOnly && keys.some((key) => grantable.has(key)) && (
                  <Field orientation="horizontal" className="w-auto">
                    <Checkbox
                      id={allId}
                      checked={groupState(keys, selected, grantable)}
                      onCheckedChange={(checked) =>
                        setSelected((current) =>
                          toggleGroup(
                            keys,
                            current,
                            grantable,
                            checked === true,
                          ),
                        )
                      }
                    />
                    <FieldLabel htmlFor={allId} className="font-normal">
                      Tout cocher
                    </FieldLabel>
                  </Field>
                )}
              </div>
              <FieldGroup className="gap-3">
                {items.map((item, itemIndex) => {
                  const id = `role-permission-${index}-${itemIndex}`;
                  const outOfReach = !readOnly && !grantable.has(item.key);
                  return (
                    <Field
                      key={item.key}
                      orientation="horizontal"
                      data-disabled={readOnly || outOfReach}
                    >
                      <Checkbox
                        id={id}
                        checked={selected.has(item.key)}
                        disabled={readOnly || outOfReach}
                        onCheckedChange={(checked) =>
                          toggle(item.key, checked === true)
                        }
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={id} className="font-normal">
                          {item.label}
                        </FieldLabel>
                        {outOfReach && (
                          <FieldDescription>
                            Vous n’avez pas ce droit
                          </FieldDescription>
                        )}
                      </FieldContent>
                    </Field>
                  );
                })}
              </FieldGroup>
            </div>
          );
        })}
      </div>
      <DialogFooter>
        {existing && (
          <Button
            type="button"
            variant={readOnly ? "default" : "outline"}
            onClick={() => onDuplicate(existing)}
          >
            <Copy data-icon="inline-start" />
            Dupliquer en nouveau rôle
          </Button>
        )}
        {!readOnly && (
          <Button type="submit" disabled={save.isPending}>
            {existing ? "Enregistrer le rôle" : "Créer le rôle"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}
