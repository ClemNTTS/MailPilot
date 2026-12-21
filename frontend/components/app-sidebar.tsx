"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Sun,
} from "lucide-react";

import { apiJson } from "@/app/api";
import { MailPilotMark } from "@/components/mailpilot-mark";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkSummary } from "@/components/work/use-work";
import { cn } from "@/lib/utils";
import { workTotal } from "@/lib/work";
import { isActivePath, visibleNavigation } from "@/lib/navigation";
import { useCan, useSession } from "@/components/session";
import { useThemeChoice } from "@/components/theme-choice";
import { colourThemes } from "@/lib/themes";

export { useCan, useSession, type SessionUser } from "@/components/session";

type Organization = { name: string };

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function ThemeChoices({
  theme,
  choose,
}: {
  theme: string;
  choose: (value: string) => void;
}) {
  return (
    <DropdownMenuRadioGroup value={theme} onValueChange={choose}>
      <DropdownMenuRadioItem value="light">
        <Sun />
        Clair
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="dark">
        <Moon />
        Sombre
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="system">
        <Monitor />
        Système
      </DropdownMenuRadioItem>
      <DropdownMenuSeparator />
      {[false, true].map((dark) => (
        <Fragment key={String(dark)}>
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            {dark ? "Couleurs sombres" : "Couleurs claires"}
          </DropdownMenuLabel>
          {colourThemes
            .filter((item) => item.dark === dark)
            .map((item) => (
              <DropdownMenuRadioItem key={item.key} value={item.key}>
                {/* The theme's own class on the dot: it shows its colours. */}
                <span
                  aria-hidden
                  className={cn(
                    item.key,
                    "size-4 shrink-0 rounded-full border border-border bg-background p-0.5",
                  )}
                >
                  <span className="block size-full rounded-full bg-primary" />
                </span>
                {item.label}
              </DropdownMenuRadioItem>
            ))}
        </Fragment>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const { theme, choose } = useThemeChoice();
  const user = useSession();
  const organization = useQuery({
    queryKey: ["organization"],
    queryFn: () => apiJson<Organization>("/api/v1/organization"),
  });
  const can = useCan();
  // Decisions and problems waiting for this user.
  const openWork = workTotal(useWorkSummary().data);
  const groups = visibleNavigation(can);

  async function logout() {
    try {
      await apiJson("/api/v1/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/dashboard">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <MailPilotMark className="size-5" />
                </div>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-semibold">MailPilot</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {organization.data?.name ?? "Chargement…"}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <nav aria-label="Navigation principale">
          {user.isPending && (
            <SidebarGroup>
              <SidebarMenu>
                {["w-28", "w-20", "w-24", "w-32", "w-24", "w-28"].map(
                  (width, index) => (
                    <SidebarMenuItem key={index}>
                      <div className="flex h-8 items-center gap-2 px-2">
                        <Skeleton className="size-4 rounded-md" />
                        <Skeleton className={cn("h-4", width)} />
                      </div>
                    </SidebarMenuItem>
                  ),
                )}
              </SidebarMenu>
            </SidebarGroup>
          )}
          {groups.map((group) => (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActivePath(pathname, item.href)}
                        tooltip={item.label}
                      >
                        <Link
                          href={item.href}
                          onClick={() => isMobile && setOpenMobile(false)}
                        >
                          <item.icon />
                          <span>{item.label}</span>
                        </Link>
                      </SidebarMenuButton>
                      {item.href === "/work" && openWork > 0 && (
                        <SidebarMenuBadge>{openWork}</SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            {user.data ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton
                    size="lg"
                    className="data-[state=open]:bg-sidebar-accent"
                  >
                    <Avatar className="size-8 rounded-lg">
                      <AvatarFallback className="rounded-lg">
                        {initials(user.data.full_name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 text-left leading-tight">
                      <span className="truncate font-medium">
                        {user.data.full_name}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {user.data.role_name || "Compte"}
                      </span>
                    </div>
                    <ChevronsUpDown className="ml-auto" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
                  side={isMobile ? "bottom" : "right"}
                  align="end"
                  sideOffset={4}
                >
                  <DropdownMenuLabel className="font-normal">
                    <span className="block truncate font-medium">
                      {user.data.full_name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {user.data.email}
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {isMobile ? (
                    <>
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        Thème
                      </DropdownMenuLabel>
                      {/* A side menu has no room on a phone: the choices sit in the menu. */}
                      <div className="max-h-56 overflow-y-auto">
                        <ThemeChoices theme={theme} choose={choose} />
                      </div>
                    </>
                  ) : (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <Palette />
                        Thème
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto">
                        <ThemeChoices theme={theme} choose={choose} />
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onSelect={() => void logout()}>
                      <LogOut />
                      Se déconnecter
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="flex h-12 items-center gap-2 px-2">
                <Skeleton className="size-8 rounded-lg" />
                <Skeleton className="h-4 w-28" />
              </div>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
