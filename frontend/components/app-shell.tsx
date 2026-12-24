"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleAlert } from "lucide-react";
import { Fragment, useEffect } from "react";
import { useTranslations } from "use-intl";

import { AppSidebar } from "@/components/app-sidebar";
import { useCan, useSession } from "@/components/session";
import { CommandPalette } from "@/components/command-palette";
import { AiEngineBanner } from "@/components/ai-engine-banner";
import { UpdateBanner } from "@/components/update-banner";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { ThemeSync } from "@/components/theme-choice";
import { LanguageSync } from "@/components/i18n";
import {
  type NavId,
  breadcrumbFor,
  pagePermission,
  visibleNavigation,
} from "@/lib/navigation";

function isStandalone(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/setup" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password" ||
    pathname === "/change-password" ||
    pathname.startsWith("/portal/")
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (isStandalone(pathname)) return <>{children}</>;
  return <Workspace pathname={pathname}>{children}</Workspace>;
}

function Workspace({
  pathname,
  children,
}: {
  pathname: string;
  children: React.ReactNode;
}) {
  const trail = breadcrumbFor(pathname);
  const t = useTranslations();
  const label = (id: NavId | "detail") =>
    id === "detail" ? t("common.detail") : t(`nav.items.${id}`);
  const can = useCan();
  const session = useSession();
  // A page reached by its address still needs the right that shows it in the menu.
  const needed = pagePermission(pathname);
  const waiting = Boolean(needed) && session.isPending;
  const closed = Boolean(needed && session.data && !can(needed));
  const fallback = visibleNavigation(can)[0]?.items[0];
  // A password chosen by somebody else: the person chooses their own before any screen.
  const provisional = session.data?.must_change_password === true;
  useEffect(() => {
    if (provisional) window.location.replace("/change-password");
  }, [provisional]);
  if (provisional) return null;

  return (
    <SidebarProvider>
      <AppSidebar />
      <ThemeSync />
      <LanguageSync />
      <SidebarInset className="isolate min-w-0">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 overflow-clip"
        >
          <div className="app-backdrop sticky top-0 h-svh" />
        </div>
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-1 data-[orientation=vertical]:h-4"
          />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {trail.map((item, index) => (
                <Fragment key={item.id}>
                  {index > 0 && <BreadcrumbSeparator />}
                  <BreadcrumbItem className="min-w-0">
                    {item.href ? (
                      <BreadcrumbLink asChild>
                        <Link href={item.href}>{label(item.id)}</Link>
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage className="truncate">
                        {label(item.id)}
                      </BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto">
            <CommandPalette can={can} />
          </div>
        </header>
        {can("settings.manage") && <AiEngineBanner />}
        {can("system.update") && <UpdateBanner />}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {waiting ? (
            <div className="flex flex-col gap-4">
              <Skeleton className="h-9 w-80 max-w-full" />
              <Skeleton className="h-72 w-full" />
            </div>
          ) : closed ? (
            <Alert>
              <CircleAlert />
              <AlertTitle>{t("shell.pageClosedTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-3">
                {t("shell.pageClosedBody")}
                {fallback && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={fallback.href}>
                      {t("shell.openFallback", {
                        page: t(`nav.items.${fallback.id}`),
                      })}
                    </Link>
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          ) : (
            children
          )}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
