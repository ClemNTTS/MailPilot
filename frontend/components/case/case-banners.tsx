"use client";

import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "use-intl";

import type { Detail } from "@/components/case/types";
import type { components } from "@/lib/api-schema";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { priorityLabel } from "@/lib/case-labels";
import { workHref } from "@/lib/work";

export function CaseBanners({
  data,
  openReviews,
  openProblems,
  mayDecide,
  staff,
}: {
  data: Detail;
  openReviews: Detail["reviews"];
  openProblems: components["schemas"]["OperationalExceptionOut"][];
  mayDecide: boolean;
  staff: boolean;
}) {
  const t = useTranslations();
  return (
    <>
      {openReviews.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>{t("cases.detail.decision.title")}</AlertTitle>
          <AlertDescription className="min-w-0">
            <ul className="flex flex-col gap-1">
              {openReviews.map((review) => (
                <li key={review.id} className="break-words">
                  {review.reason} ({priorityLabel(t, review.priority).label})
                </li>
              ))}
            </ul>
            {mayDecide && staff ? (
              <Button asChild variant="outline" size="sm" className="mt-2">
                <Link
                  href={workHref("decisions", {
                    q: data.case.external_reference,
                  })}
                >
                  {t("cases.detail.decision.decide")}
                </Link>
              </Button>
            ) : (
              <p className="mt-2 text-muted-foreground">
                {t("cases.detail.decision.waiting")}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}
      {openProblems.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>
            {t("cases.detail.problems.title", { count: openProblems.length })}
          </AlertTitle>
          <AlertDescription className="min-w-0">
            <ul className="flex flex-col gap-1">
              {openProblems.map((problem) => (
                <li key={problem.id} className="break-words">
                  {problem.cause}
                </li>
              ))}
            </ul>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link
                href={workHref("problems", {
                  q: data.case.external_reference,
                })}
              >
                {t("cases.detail.problems.settle")}
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
