"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";
import { useTranslations } from "use-intl";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronsUpDown,
  Languages,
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
import { useLanguageChoice } from "@/components/i18n";
import { roleName } from "@/components/users/roles";
import { localeNames, locales } from "@/lib/i18n";
import { sideThemes } from "@/lib/themes";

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

/** A dot in the colour's own class: it shows that colour whatever the page wears. */
function Swatch({ colour }: { colour: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        colour,
        "size-4 shrink-0 rounded-full border border-border bg-background p-0.5",
      )}
    >
      <span className="block size-full rounded-full bg-primary" />
    </span>
  );
}

function ThemeChoices() {
  const t = useTranslations("theme");
  const { mode, colours, chooseMode, chooseColour } = useThemeChoice();
  return (
    <>
      <DropdownMenuLabel className="text-xs text-muted-foreground">
        {t("mode")}
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup value={mode} onValueChange={chooseMode}>
        <DropdownMenuRadioItem value="light">
          <Sun />
          {t("light")}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">
          <Moon />
          {t("dark")}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="system">
          <Monitor />
          {t("system")}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {(["light", "dark"] as const).map((side) => (
        <Fragment key={side}>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            {side === "light" ? t("lightColour") : t("darkColour")}
          </DropdownMenuLabel>
          {/* Each side keeps its colour: choosing one leaves the mode as it is. */}
          <DropdownMenuRadioGroup
            value={colours[side]}
            onValueChange={(value) => chooseColour(side, value)}
          >
            {sideThemes[side].map((colour) => (
              <DropdownMenuRadioItem key={colour} value={colour}>
                <Swatch colour={colour} />
                {t(`names.${colour}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Fragment>
      ))}
    </>
  );
}

function LanguageChoices() {
  const { locale, choose } = useLanguageChoice();
  return (
    <DropdownMenuRadioGroup value={locale} onValueChange={choose}>
      {locales.map((item) => (
        // Each language in its own words, and announced as such to a screen reader.
        <DropdownMenuRadioItem key={item} value={item} lang={item}>
          {localeNames[item]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const t = useTranslations();
  const { isMobile, setOpenMobile } = useSidebar();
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
        <nav aria-label={t("nav.main")}>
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
            <SidebarGroup key={group.id}>
              <SidebarGroupLabel>
                {t(`nav.groups.${group.id}`)}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActivePath(pathname, item.href)}
                        tooltip={t(`nav.items.${item.id}`)}
                      >
                        <Link
                          href={item.href}
                          onClick={() => isMobile && setOpenMobile(false)}
                        >
                          <item.icon />
                          <span>{t(`nav.items.${item.id}`)}</span>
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
                        {user.data.role_name
                          ? roleName(t, user.data.role, user.data.role_name)
                          : t("shell.account")}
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
                        {t("language.label")}
                      </DropdownMenuLabel>
                      <LanguageChoices />
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel className="text-xs text-muted-foreground">
                        {t("theme.label")}
                      </DropdownMenuLabel>
                      {/* A side menu has no room on a phone: the choices sit in the menu. */}
                      <div className="max-h-56 overflow-y-auto">
                        <ThemeChoices />
                      </div>
                    </>
                  ) : (
                    <>
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <Languages />
                          {t("language.label")}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="min-w-40">
                          <LanguageChoices />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          <Palette />
                          {t("theme.label")}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto">
                          <ThemeChoices />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onSelect={() => void logout()}>
                      <LogOut />
                      {t("shell.logout")}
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
