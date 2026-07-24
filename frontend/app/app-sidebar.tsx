"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  BookOpenText,
  Boxes,
  FileCheck2,
  FileStack,
  FlaskConical,
  Gauge,
  LibraryBig,
  LogOut,
  Mail,
  Menu,
  Settings,
  ShieldCheck,
  ShieldAlert,
  Users,
} from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { apiJson } from "./api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { MailPilotMark } from "@/components/mailpilot-mark";

type User = {
  full_name: string;
  email: string;
  role: "admin" | "operator" | "reviewer" | "viewer";
};
type Organization = { name: string };
type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: User["role"][];
};

const links: NavItem[] = [
  {
    href: "/dashboard",
    label: "Tableau de bord",
    icon: Gauge,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  {
    href: "/cases",
    label: "Dossiers",
    icon: FileStack,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  {
    href: "/reviews",
    label: "Revues",
    icon: FileCheck2,
    roles: ["admin", "operator", "reviewer"],
  },
  {
    href: "/exceptions",
    label: "Exceptions",
    icon: ShieldAlert,
    roles: ["admin", "operator", "reviewer"],
  },
  {
    href: "/sandbox",
    label: "Sandbox",
    icon: FlaskConical,
    roles: ["admin", "operator", "reviewer"],
  },
  {
    href: "/case-types",
    label: "Types de dossier",
    icon: Boxes,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  {
    href: "/catalog",
    label: "Catalogue",
    icon: LibraryBig,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  { href: "/mailboxes", label: "Boîtes e-mail", icon: Mail, roles: ["admin"] },
  {
    href: "/procedures",
    label: "Procédures",
    icon: BookOpenText,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  {
    href: "/templates",
    label: "Templates",
    icon: Archive,
    roles: ["admin", "operator", "reviewer", "viewer"],
  },
  { href: "/users", label: "Utilisateurs", icon: Users, roles: ["admin"] },
  { href: "/audit", label: "Audit", icon: ShieldCheck, roles: ["admin"] },
  { href: "/settings", label: "Paramètres", icon: Settings, roles: ["admin"] },
];

const roleLabels: Record<User["role"], string> = {
  admin: "Administrateur",
  operator: "Opérateur",
  reviewer: "Relecteur",
  viewer: "Lecture seule",
};

export function AppSidebar() {
  const pathname = usePathname();
  const isLogin = pathname === "/login" || pathname.startsWith("/portal/");
  const [mobileOpen, setMobileOpen] = useState(false);
  const user = useQuery({
    queryKey: ["session"],
    queryFn: () => apiJson<User>("/api/v1/auth/me"),
    enabled: !isLogin,
  });
  const organization = useQuery({
    queryKey: ["organization"],
    queryFn: () => apiJson<Organization>("/api/v1/organization"),
    enabled: !isLogin,
  });

  if (isLogin) return null;

  async function logout() {
    try {
      await apiJson("/api/v1/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  const visibleLinks = links.filter(
    (item) => user.data && item.roles.includes(user.data.role),
  );

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-40 flex w-[17rem] flex-col border-r border-white/10 bg-[#0b1f3a] text-slate-200 max-[900px]:w-[4.75rem] max-[600px]:inset-x-0 max-[600px]:bottom-auto max-[600px]:h-16 max-[600px]:w-full max-[600px]:flex-row">
        <div className="flex h-20 items-center gap-3 border-b border-white/10 px-5 max-[900px]:justify-center max-[900px]:px-2 max-[600px]:h-16">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br from-cyan-400 to-blue-600 text-white shadow-lg shadow-blue-500/25 ring-1 ring-white/20">
            <MailPilotMark className="size-7" />
          </div>
          <div className="max-[900px]:hidden">
            <p className="m-0 text-[17px] font-bold tracking-tight text-white">
              MailPilot
            </p>
            <p className="m-0 text-[10px] font-semibold uppercase tracking-[.16em] text-blue-200">
              Operations cloud
            </p>
          </div>
        </div>

        <div className="px-4 pb-3 pt-5 max-[900px]:hidden">
          <p className="truncate text-xs font-medium text-slate-400">
            {organization.data?.name ?? "Chargement…"}
          </p>
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="ml-auto mr-2 hidden text-white hover:bg-white/10 hover:text-white max-[600px]:inline-flex"
          aria-label="Ouvrir la navigation"
          onClick={() => setMobileOpen(true)}
        >
          <Menu />
        </Button>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2 max-[900px]:px-2 max-[600px]:hidden">
          {visibleLinks.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                href={item.href}
                key={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-slate-300 transition-colors hover:bg-white/8 hover:text-white max-[900px]:justify-center max-[900px]:px-0",
                  active && "text-white",
                )}
                title={item.label}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-active"
                    className="absolute inset-0 rounded-lg bg-blue-500/18 ring-1 ring-inset ring-blue-400/20"
                    transition={{ type: "spring", stiffness: 420, damping: 35 }}
                  />
                )}
                <span
                  className="relative flex size-5 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <Icon className="block size-[18px] shrink-0" />
                </span>
                <span className="relative max-[900px]:hidden">
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4 max-[900px]:p-2 max-[600px]:ml-auto max-[600px]:border-0">
          {user.data ? (
            <div className="space-y-3 max-[900px]:space-y-1">
              <div className="max-[900px]:hidden">
                <p className="truncate text-sm font-semibold text-white">
                  {user.data.full_name}
                </p>
                <p className="truncate text-xs text-slate-400">
                  {user.data.email}
                </p>
                <Badge className="mt-2 border-blue-400/15 bg-blue-400/10 text-blue-100">
                  {roleLabels[user.data.role]}
                </Badge>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-slate-300 hover:bg-white/8 hover:text-white max-[900px]:size-10 max-[900px]:justify-center max-[900px]:px-0"
                onClick={() => void logout()}
                title="Se déconnecter"
              >
                <LogOut />
                <span className="max-[900px]:hidden">Se déconnecter</span>
              </Button>
            </div>
          ) : (
            <div className="h-10 animate-pulse rounded-lg bg-white/8" />
          )}
        </div>
      </aside>
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent className="top-20 max-h-[calc(100vh-6rem)] translate-y-0 overflow-y-auto sm:max-w-sm min-[601px]:hidden">
          <DialogHeader>
            <DialogTitle>Navigation MailPilot</DialogTitle>
            <DialogDescription>
              Accédez aux espaces autorisés pour votre rôle.
            </DialogDescription>
          </DialogHeader>
          <nav className="grid gap-2" aria-label="Navigation mobile">
            {visibleLinks.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Button
                  key={item.href}
                  asChild
                  variant={active ? "default" : "outline"}
                  className="justify-start"
                >
                  <Link href={item.href} onClick={() => setMobileOpen(false)}>
                    <Icon className="size-4 shrink-0" />
                    {item.label}
                  </Link>
                </Button>
              );
            })}
          </nav>
        </DialogContent>
      </Dialog>
    </>
  );
}
