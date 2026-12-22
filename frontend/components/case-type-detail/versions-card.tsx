"use client";

import Link from "next/link";

import { useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

import type { CaseType } from "./types";

export function VersionsCard({
  id,
  versions,
}: {
  id: string;
  versions: { data?: CaseType[] };
}) {
  const t = useTranslations();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("caseTypes.versions.title")}</CardTitle>
        <CardDescription>{t("caseTypes.versions.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {versions.data?.map((version) => (
          <Button
            key={version.id}
            asChild
            variant={version.id === id ? "default" : "outline"}
            size="sm"
          >
            <Link href={`/case-types/${version.id}`}>
              {version.status === "published"
                ? t("caseTypes.versions.published", {
                    version: version.version,
                  })
                : t("caseTypes.versions.draft", { version: version.version })}
            </Link>
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}
