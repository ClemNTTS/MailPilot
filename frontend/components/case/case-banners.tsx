"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MailX, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "use-intl";

import { CaseTypeChoice } from "@/components/case/case-type-choice";
import type { Detail } from "@/components/case/types";
import type { components } from "@/lib/api-schema";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/app/api";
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
  const queryClient = useQueryClient();
  const requalify = useMutation({
    mutationFn: () =>
      api.post("/api/v1/cases/{case_id}/requalify", {
        path: { case_id: data.case.id },
      }),
    onSuccess: async () => {
      toast.success(t("cases.detail.offTopic.done"));
      await queryClient.invalidateQueries({
        queryKey: ["case-detail", data.case.id],
      });
      // The banner is gone with its button: the keyboard goes to the title of the page.
      const title = document.querySelector<HTMLElement>("h1");
      title?.setAttribute("tabindex", "-1");
      title?.focus();
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <>
      <CaseTypeChoice data={data} mayDecide={mayDecide && staff} />
      {data.case.status === "off_topic" && (
        <Alert className="mb-4">
          <MailX />
          <AlertTitle>{t("cases.detail.offTopic.title")}</AlertTitle>
          <AlertDescription className="min-w-0">
            <p>{t("cases.detail.offTopic.text")}</p>
            {mayDecide && staff && (
              <>
                <p id="requalify-help" className="mt-2">
                  {t("cases.detail.offTopic.requalifyHelp", {
                    email: data.case.sender_email,
                  })}
                </p>
                <Button
                  variant="outline"
                  className="mt-2"
                  aria-describedby="requalify-help"
                  disabled={requalify.isPending}
                  onClick={() => requalify.mutate()}
                >
                  {t("cases.detail.offTopic.requalify")}
                </Button>
              </>
            )}
          </AlertDescription>
        </Alert>
      )}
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
