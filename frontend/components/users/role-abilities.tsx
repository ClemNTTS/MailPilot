"use client";

import {
  Check,
  ClipboardCheck,
  Eye,
  FolderKanban,
  type LucideIcon,
  Minus,
  ShieldCheck,
  UserCog,
} from "lucide-react";
import { useTranslations } from "use-intl";

import { type Permission, roleAbilities } from "./accounts";
import {
  groupLabel,
  permissionLabel,
  type Role,
  roleDescription,
} from "./roles";

const icons: Record<string, LucideIcon> = {
  admin: ShieldCheck,
  reviewer: ClipboardCheck,
  operator: FolderKanban,
  viewer: Eye,
};

/** One picture per shipped role; the roles an organization writes share another one. */
export function RoleIcon({
  roleKey,
  className,
}: {
  roleKey: string;
  className?: string;
}) {
  const Icon = icons[roleKey] ?? UserCog;
  return <Icon aria-hidden className={className} />;
}

/**
 * What a role may do, written from its permissions: the same list the server checks. A line
 * per group says how much of it the role holds; opening it lists each right, held or not.
 */
export function RoleAbilities({
  role,
  catalogue,
}: {
  role: Pick<Role, "key" | "description" | "permissions">;
  catalogue: Permission[];
}) {
  const t = useTranslations();
  const abilities = roleAbilities(role, catalogue);
  const description = roleDescription(t, role.key, role.description);
  return (
    <div className="flex flex-col gap-2 text-sm">
      {description && <p>{description}</p>}
      <p className="text-xs text-muted-foreground">
        {t("users.abilities.count", {
          granted: abilities.reduce(
            (count, item) => count + item.granted.length,
            0,
          ),
          total: catalogue.length,
        })}
      </p>
      {abilities.map((ability) => {
        const group = groupLabel(t, ability.group);
        const total = ability.granted.length + ability.denied.length;
        return (
          <details key={ability.group} aria-label={group} className="group">
            <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="font-medium">{group}</span>
              <span className="text-muted-foreground">
                {" — "}
                {ability.granted.length === 0
                  ? t("users.abilities.none")
                  : ability.granted.length === total
                    ? t("users.abilities.all")
                    : t("users.abilities.some", {
                        granted: ability.granted.length,
                        total,
                      })}
              </span>
            </summary>
            <ul className="mt-1 flex flex-col gap-0.5 pl-1">
              {ability.granted.map((permission) => (
                <li key={permission.key} className="flex gap-1.5">
                  <Check
                    aria-hidden
                    className="mt-0.5 size-3.5 shrink-0 text-success"
                  />
                  {permissionLabel(t, permission.key, permission.label)}
                </li>
              ))}
              {ability.denied.map((permission) => (
                <li
                  key={permission.key}
                  className="flex gap-1.5 text-muted-foreground"
                >
                  <Minus aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    <span className="sr-only">
                      {t("users.abilities.denied")}{" "}
                    </span>
                    {permissionLabel(t, permission.key, permission.label)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
