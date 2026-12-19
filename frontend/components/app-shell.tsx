"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";

import { AppSidebar, useSession } from "@/components/app-sidebar";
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
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { breadcrumbFor } from "@/lib/navigation";

function isStandalone(pathname: string): boolean {
  return (
    pathname === "/" || pathname === "/login" || pathname.startsWith("/portal/")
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
  const role = useSession().data?.role;

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-1 data-[orientation=vertical]:h-4"
          />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {trail.map((item, index) => (
                <Fragment key={item.label}>
                  {index > 0 && <BreadcrumbSeparator />}
                  <BreadcrumbItem className="min-w-0">
                    {item.href ? (
                      <BreadcrumbLink asChild>
                        <Link href={item.href}>{item.label}</Link>
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage className="truncate">
                        {item.label}
                      </BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto">
            <CommandPalette role={role} />
          </div>
        </header>
        {role === "admin" && <AiEngineBanner />}
        {role === "admin" && <UpdateBanner />}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
