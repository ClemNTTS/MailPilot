"use client";

import {
  CircleCheck,
  Download,
  FileText,
  Mail,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "use-intl";

import { Nothing, Row, Section } from "@/components/case/case-section";
import type { Detail } from "@/components/case/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TabsContent } from "@/components/ui/tabs";
import {
  attachmentStatusLabel,
  severityLabel,
  validationLabel,
} from "@/lib/case-labels";
import type { ExchangeState } from "@/lib/exchange";

/** How close the quoted passage is to the case, as `cases.detail.procedures.origin` names it. */
const matchKey = (score: number) =>
  score >= 0.5 ? "close" : score >= 0.3 ? "near" : "far";

export function ValidationsTab({ data }: { data: Detail }) {
  const t = useTranslations();
  return (
    <TabsContent value="validations">
      <Section
        title={t("cases.detail.validations.title")}
        description={t("cases.detail.validations.description")}
      >
        {data.validations.length ? (
          data.validations.map((item) => {
            const result = validationLabel(t, item.result);
            return (
              <Row key={item.id}>
                {result.tone === "success" ? (
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" />
                ) : (
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{item.title}</p>
                    <Badge variant={result.tone}>{result.label}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {item.explanation}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("cases.detail.validations.meta", {
                      confidence: Math.round(item.confidence * 100),
                      severity: severityLabel(t, item.severity),
                    })}
                  </p>
                </div>
              </Row>
            );
          })
        ) : (
          <Nothing text={t("cases.detail.validations.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}

export function ProceduresTab({ data }: { data: Detail }) {
  const t = useTranslations();
  return (
    <TabsContent value="procedures">
      <Section
        title={t("cases.detail.procedures.title")}
        description={t("cases.detail.procedures.description")}
      >
        {data.procedure_citations.length ? (
          data.procedure_citations.map((item) => {
            const proven = item.status !== "insufficient_source";
            return (
              <Row key={item.id}>
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{item.conclusion}</p>
                    <Badge variant={proven ? "success" : "warning"}>
                      {proven
                        ? t("cases.detail.procedures.proven")
                        : t("cases.detail.procedures.unproven")}
                    </Badge>
                  </div>
                  {item.excerpt && (
                    <blockquote className="mt-2 border-l-2 pl-3 text-sm text-muted-foreground">
                      {t("cases.detail.procedures.quoted", {
                        text: item.excerpt,
                      })}
                    </blockquote>
                  )}
                  {item.procedure_name ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t("cases.detail.procedures.origin", {
                        name: item.procedure_name,
                        version: item.procedure_version ?? "",
                        page: item.page ?? 0,
                        match: matchKey(item.score),
                      })}
                    </p>
                  ) : (
                    !proven && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t("cases.detail.procedures.checkYourself")}
                      </p>
                    )
                  )}
                </div>
              </Row>
            );
          })
        ) : (
          <Nothing text={t("cases.detail.procedures.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}

export function EmailsTab({
  data,
  exchange,
  dateTime,
}: {
  data: Detail;
  exchange: ExchangeState;
  dateTime: (value: string) => string;
}) {
  const t = useTranslations();
  return (
    <TabsContent value="emails">
      <Section
        title={t("cases.detail.emails.title")}
        description={t("cases.detail.emails.description", {
          state: exchange.title,
        })}
      >
        {data.emails.length ? (
          data.emails.map((item) => (
            <Row key={item.id}>
              <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <article className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{item.subject}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("cases.detail.emails.route", {
                        sender: item.sender,
                        recipients: item.recipients.join(", "),
                        date: dateTime(item.received_at),
                      })}
                    </p>
                  </div>
                  <Badge
                    variant={
                      item.direction === "inbound" ? "secondary" : "outline"
                    }
                  >
                    {item.direction === "inbound"
                      ? t("cases.detail.emails.inbound")
                      : item.send_status === "failed" ||
                          item.send_status === "blocked"
                        ? t("cases.detail.emails.notSent")
                        : t("cases.detail.emails.outbound")}
                  </Badge>
                </div>
                <p className="mt-2 text-sm whitespace-pre-wrap">
                  {item.body_text}
                </p>
              </article>
            </Row>
          ))
        ) : (
          <Nothing text={t("cases.detail.emails.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}

export function AttachmentsTab({
  data,
  mayDownload,
}: {
  data: Detail;
  mayDownload: boolean;
}) {
  const t = useTranslations();
  return (
    <TabsContent value="attachments">
      <Section
        title={t("cases.detail.attachments.title")}
        description={t("cases.detail.attachments.description")}
      >
        {data.attachments.length ? (
          data.attachments.map((item) => {
            const state = attachmentStatusLabel(t, item.status);
            return (
              <Row key={item.id}>
                <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium">
                      {item.filename}
                    </p>
                    <Badge variant={state.tone}>{state.label}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("cases.detail.attachments.size", {
                      size: Math.ceil(item.size / 1024),
                    })}
                    {item.page_count
                      ? ` · ${t("cases.detail.attachments.pages", { count: item.page_count })}`
                      : ""}
                  </p>
                  {item.security_reason && (
                    <p className="mt-1 text-sm text-destructive">
                      {t("cases.detail.attachments.quarantined", {
                        reason: item.security_reason,
                      })}
                    </p>
                  )}
                </div>
                {mayDownload && item.status !== "quarantined" && (
                  <Button asChild variant="outline" size="sm">
                    <a href={item.download_url}>
                      <Download data-icon="inline-start" />
                      {t("common.download")}
                    </a>
                  </Button>
                )}
              </Row>
            );
          })
        ) : (
          <Nothing text={t("cases.detail.attachments.empty")} />
        )}
      </Section>
    </TabsContent>
  );
}
