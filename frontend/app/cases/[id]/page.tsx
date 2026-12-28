"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CircleAlert, Link2, RefreshCw, Send } from "lucide-react";

import { useLocale, useTranslations } from "use-intl";
import { useCan } from "@/components/session";
import { CaseBanners } from "@/components/case/case-banners";
import {
  AttachmentsTab,
  EmailsTab,
  ProceduresTab,
  ValidationsTab,
} from "@/components/case/case-check-tabs";
import {
  AuditTab,
  DocumentsTab,
  PipelineTab,
} from "@/components/case/case-run-tabs";
import { CaseSummary } from "@/components/case/case-summary";
import { CorrectionDialog } from "@/components/case/correction-dialog";
import { FieldList } from "@/components/case/field-list";
import { PortalDialog } from "@/components/case/portal-dialog";
import { SourceViewer } from "@/components/case/source-viewer";
import type { CaseValue } from "@/components/case/types";
import {
  useCaseMutations,
  useCaseQueries,
} from "@/components/case/use-case-detail";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { riskLabel } from "@/lib/case-labels";
import { exchangeState } from "@/lib/exchange";
import { intlLocale } from "@/lib/i18n";
import { canDecideCases, canSeeWork } from "@/lib/work";

export default function CaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const dateTime = (value: string) => new Date(value).toLocaleString(locale);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CaseValue>();
  const [draft, setDraft] = useState("");
  const [comment, setComment] = useState(() =>
    t("cases.detail.correction.defaultComment"),
  );
  const [step, setStep] = useState("validation");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [chosenSource, setChosenSource] = useState<string>();
  const [portalOpen, setPortalOpen] = useState(false);
  const [portalRecipient, setPortalRecipient] = useState("");
  const [portalFields, setPortalFields] = useState<string[]>([]);
  const [portalDocuments, setPortalDocuments] = useState(() =>
    t("cases.detail.portal.documentsDefault"),
  );
  const [createdPortalUrl, setCreatedPortalUrl] = useState("");
  const can = useCan();
  const staff = canSeeWork(can);
  const mayDecide = canDecideCases(can);
  const mayContact = can("cases.contact");
  const mayReprocess = can("cases.reprocess");
  const mayDownload = can("cases.download");
  const mayGenerate = can("documents.generate");
  const { detail, problems, portalLinks } = useCaseQueries({
    id,
    staff,
    mayContact,
  });
  const {
    refresh,
    correct,
    requestInfo,
    retry,
    generate,
    createPortal,
    revokePortal,
  } = useCaseMutations({
    id,
    t,
    queryClient,
    editing,
    setEditing,
    draft,
    comment,
    portalRecipient,
    portalFields,
    portalDocuments,
    setCreatedPortalUrl,
  });

  if (detail.isPending)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-24" />
        <Skeleton className="h-96" />
      </div>
    );
  if (!detail.data || detail.error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>
          {detail.error?.message || t("cases.detail.notFound")}
        </AlertDescription>
      </Alert>
    );
  const data = detail.data;
  const missing = data.values.filter((item) => item.required && !item.value);
  const uncertain = data.values.filter(
    (item) =>
      item.value &&
      item.value.source_type !== "human" &&
      item.value.confidence < 0.85,
  );
  const openReviews = data.reviews.filter((item) => item.status !== "resolved");
  const openProblems = (problems.data ?? []).filter(
    (item) => item.case_id === id,
  );
  const exchange = exchangeState(t, {
    status: data.case.status,
    emails: data.emails,
    missing: missing.length,
    openReview: openReviews.length > 0,
    canDecide: mayDecide,
  });
  const received = data.emails.filter((item) => item.direction === "inbound");
  const failedChecks = data.validations.filter(
    (item) => !["pass", "passed"].includes(item.result),
  );
  const busy =
    correct.isPending ||
    requestInfo.isPending ||
    retry.isPending ||
    generate.isPending;
  const error =
    correct.error || requestInfo.error || retry.error || generate.error;
  const risk = riskLabel(t, data.case.risk_level);
  const selectedField = data.values.find((item) => item.key === selectedKey);
  const sourceId =
    chosenSource ??
    data.emails.find((item) => item.direction === "inbound")?.id ??
    data.emails[0]?.id ??
    data.attachments.find((item) => item.status !== "quarantined")?.id;

  function selectField(field: CaseValue) {
    setSelectedKey(field.key);
    const source =
      field.value?.source_attachment_id ?? field.value?.source_email_id;
    if (source) setChosenSource(source);
  }
  function editField(field: CaseValue) {
    setEditing(field);
    setDraft(field.value?.display_value || "");
  }

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2.5">
        <Link href="/cases">
          <ArrowLeft data-icon="inline-start" />
          {t("cases.detail.back")}
        </Link>
      </Button>
      <PageHeader
        title={data.case.title}
        description={`${data.case.external_reference} · ${data.case.sender_name ? `${data.case.sender_name} · ` : ""}${data.case.sender_email}`}
        actions={
          <>
            {mayReprocess && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => retry.mutate(undefined)}
              >
                <RefreshCw data-icon="inline-start" />
                {t("cases.detail.actions.reanalyse")}
              </Button>
            )}
            {mayContact && (
              <Button
                variant="outline"
                onClick={() => {
                  setPortalRecipient(data.case.sender_email);
                  setPortalFields(missing.map((item) => item.key));
                  setCreatedPortalUrl("");
                  setPortalOpen(true);
                }}
              >
                <Link2 data-icon="inline-start" />
                {t("cases.detail.actions.createLink")}
              </Button>
            )}
            {mayContact && (
              <Button
                disabled={busy || !missing.length}
                onClick={() =>
                  requestInfo.mutate(missing.map((item) => item.label))
                }
              >
                <Send data-icon="inline-start" />
                {t("cases.detail.actions.requestInformation")}
              </Button>
            )}
          </>
        }
      />

      {error && (
        <Alert variant="destructive" className="mb-4">
          <CircleAlert />
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )}
      <CaseBanners
        data={data}
        openReviews={openReviews}
        openProblems={openProblems}
        mayDecide={mayDecide}
        staff={staff}
      />

      <CaseSummary
        data={data}
        risk={risk}
        missing={missing}
        uncertain={uncertain}
        failedChecks={failedChecks}
        exchange={exchange}
        received={received}
        openType={can("case_types.view")}
      />

      <Tabs defaultValue="data">
        <TabsList>
          <TabsTrigger value="data">{t("cases.detail.tabs.data")}</TabsTrigger>
          <TabsTrigger value="validations">
            {t("cases.detail.tabs.validations")}
            {failedChecks.length > 0 && (
              <Badge variant="warning">{failedChecks.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="procedures">
            {t("cases.detail.tabs.procedures")}
          </TabsTrigger>
          <TabsTrigger value="emails">
            {t("cases.detail.tabs.emails")}
          </TabsTrigger>
          <TabsTrigger value="attachments">
            {t("cases.detail.tabs.attachments")}
          </TabsTrigger>
          <TabsTrigger value="documents">
            {t("cases.detail.tabs.documents")}
          </TabsTrigger>
          <TabsTrigger value="pipeline">
            {t("cases.detail.tabs.pipeline")}
          </TabsTrigger>
          <TabsTrigger value="audit">
            {t("cases.detail.tabs.audit")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="data">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <SourceViewer
              emails={data.emails}
              attachments={data.attachments}
              canDownload={mayDownload}
              sourceId={sourceId}
              onSourceChange={setChosenSource}
              field={selectedField}
            />
            <FieldList
              values={data.values}
              selectedKey={selectedKey}
              onSelect={selectField}
              onEdit={can("cases.edit") ? editField : undefined}
            />
          </div>
        </TabsContent>

        <ValidationsTab data={data} />

        <ProceduresTab data={data} />

        <EmailsTab data={data} exchange={exchange} dateTime={dateTime} />

        <AttachmentsTab data={data} mayDownload={mayDownload} />

        <DocumentsTab
          data={data}
          mayGenerate={mayGenerate}
          mayDownload={mayDownload}
          busy={busy}
          refresh={refresh}
          generate={generate}
          dateTime={dateTime}
        />

        <PipelineTab
          data={data}
          mayReprocess={mayReprocess}
          busy={busy}
          step={step}
          setStep={setStep}
          retry={retry}
          dateTime={dateTime}
        />

        <AuditTab data={data} dateTime={dateTime} />
      </Tabs>

      <PortalDialog
        data={data}
        portalOpen={portalOpen}
        setPortalOpen={setPortalOpen}
        portalRecipient={portalRecipient}
        setPortalRecipient={setPortalRecipient}
        portalFields={portalFields}
        setPortalFields={setPortalFields}
        portalDocuments={portalDocuments}
        setPortalDocuments={setPortalDocuments}
        createdPortalUrl={createdPortalUrl}
        createPortal={createPortal}
        revokePortal={revokePortal}
        portalLinks={portalLinks}
      />

      <CorrectionDialog
        editing={editing}
        setEditing={setEditing}
        draft={draft}
        setDraft={setDraft}
        comment={comment}
        setComment={setComment}
        correct={correct}
      />
    </>
  );
}
