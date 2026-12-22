"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Clock3,
  Eye,
  Search,
  ShieldAlert,
  Undo2,
  UserCheck,
} from "lucide-react";
import { useState } from "react";

import { useLocale, useTranslations } from "use-intl";
import { apiJson, apiList } from "@/app/api";
import { useCan } from "@/components/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select-native";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  workPriorities,
  workPriorityChoice,
  workPriorityName,
} from "@/components/work/priority";
import { useAssignableUsers } from "@/components/work/use-work";
import {
  priorityLabel,
  reviewStatusLabel,
  validationLabel,
} from "@/lib/case-labels";
import { intlLocale } from "@/lib/i18n";
import {
  canAssignDecisions,
  canPrioritiseDecisions,
  canReleaseDecision,
  decisionActions,
  workSummaryKey,
} from "@/lib/work";

type Evidence = {
  id: string;
  title: string;
  explanation: string;
  result: string;
  confidence: number;
};
type Review = {
  id: string;
  case_id: string;
  case_reference: string;
  case_title: string;
  reason: string;
  priority: string;
  status: string;
  assigned_to?: string;
  assigned_name?: string;
  locked_by?: string;
  due_at?: string;
  decision?: string;
  comment?: string;
  can_decide?: boolean;
  can_claim?: boolean;
  evidence: Evidence[];
};

/** Every decision still to take, whoever holds it: the server's own filter. */
const TODO = "todo";

export function DecisionsPanel({
  initialQuery = "",
}: {
  initialQuery?: string;
}) {
  const t = useTranslations();
  const locale = intlLocale(useLocale());
  const queryClient = useQueryClient();
  const can = useCan();
  const canAssign = canAssignDecisions(can);
  const canPrioritise = canPrioritiseDecisions(can);
  const [search, setSearch] = useState(initialQuery);
  const [status, setStatus] = useState(TODO);
  const [priority, setPriority] = useState("");
  const [dueDates, setDueDates] = useState<Record<string, string>>({});
  const [deciding, setDeciding] = useState<Review>();
  const [decision, setDecision] = useState<"approved" | "rejected">("approved");
  const [comment, setComment] = useState("");
  const [notifySender, setNotifySender] = useState(true);
  const [notifyRejection, setNotifyRejection] = useState(false);
  const [senderMessage, setSenderMessage] = useState("");
  const [message, setMessage] = useState<string>();
  const query = new URLSearchParams({ page_size: "100" });
  if (status) query.set("status", status);
  if (priority) query.set("priority", priority);
  if (search.trim()) query.set("q", search.trim());

  const reviews = useQuery({
    queryKey: ["reviews", status, priority, search.trim()],
    queryFn: () => apiList<Review>(`/api/v1/reviews?${query}`),
  });
  // Only people who may decide, and only asked for by someone who hands decisions out.
  const users = useAssignableUsers("decisions", canAssign);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["reviews"] }),
      queryClient.invalidateQueries({ queryKey: workSummaryKey }),
      queryClient.invalidateQueries({ queryKey: ["metrics"] }),
    ]);
  };
  const assign = useMutation({
    mutationFn: ({ reviewId, userId }: { reviewId: string; userId: string }) =>
      apiJson(`/api/v1/reviews/${reviewId}/assign`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assigned_to: userId,
          due_at: dueDates[reviewId]
            ? new Date(`${dueDates[reviewId]}T17:00:00`).toISOString()
            : null,
        }),
      }),
    onSuccess: async () => {
      setMessage(t("workQueue.decisions.notice.assigned"));
      await refresh();
    },
  });
  const claim = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/reviews/${id}/claim`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(t("workQueue.decisions.notice.claimed"));
      await refresh();
    },
  });
  const release = useMutation({
    mutationFn: (id: string) =>
      apiJson(`/api/v1/reviews/${id}/release`, { method: "POST" }),
    onSuccess: async () => {
      setMessage(t("workQueue.decisions.notice.released"));
      await refresh();
    },
  });
  const changePriority = useMutation({
    mutationFn: ({ id, value }: { id: string; value: string }) =>
      apiJson(`/api/v1/reviews/${id}/priority`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ priority: value }),
      }),
    onSuccess: async () => {
      setMessage(t("workQueue.decisions.notice.priorityChanged"));
      await refresh();
    },
  });
  const resolve = useMutation({
    mutationFn: () =>
      apiJson(`/api/v1/reviews/${deciding?.id}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision,
          comment,
          notify_sender:
            decision === "approved" ? notifySender : notifyRejection,
          sender_message:
            decision === "rejected" && notifyRejection
              ? senderMessage.trim()
              : undefined,
        }),
      }),
    onSuccess: async () => {
      setMessage(t("workQueue.decisions.notice.resolved"));
      setDeciding(undefined);
      setComment("");
      setNotifyRejection(false);
      setSenderMessage("");
      await refresh();
    },
  });
  const error =
    reviews.error ||
    assign.error ||
    claim.error ||
    release.error ||
    changePriority.error;
  const items = reviews.data ?? [];
  const filtered = status !== TODO || priority !== "" || search.trim() !== "";

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-sm text-muted-foreground">
        {t("workQueue.decisions.intro")}
      </p>
      {(message || error) && (
        <Alert variant={error ? "destructive" : "default"}>
          <AlertDescription>{error?.message || message}</AlertDescription>
        </Alert>
      )}
      <FieldGroup className="grid gap-4 sm:grid-cols-2 lg:max-w-4xl lg:grid-cols-3">
        <Field className="min-w-0 sm:col-span-2 lg:col-span-1">
          <FieldLabel htmlFor="decisions-search">
            {t("common.search")}
          </FieldLabel>
          <div className="relative">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="decisions-search"
              className="pl-9"
              placeholder={t("workQueue.decisions.filters.searchPlaceholder")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </Field>
        <Field className="min-w-0">
          <FieldLabel htmlFor="decisions-status">
            {t("workQueue.decisions.filters.progress")}
          </FieldLabel>
          <NativeSelect
            id="decisions-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value={TODO}>
              {t("workQueue.decisions.filters.todo")}
            </option>
            <option value="open">
              {t("workQueue.decisions.filters.open")}
            </option>
            <option value="in_progress">
              {t("workQueue.decisions.filters.inProgress")}
            </option>
            <option value="resolved">
              {t("workQueue.decisions.filters.resolved")}
            </option>
            <option value="">{t("workQueue.decisions.filters.all")}</option>
          </NativeSelect>
        </Field>
        <Field className="min-w-0">
          <FieldLabel htmlFor="decisions-priority">
            {t("workQueue.priorityLabel")}
          </FieldLabel>
          <NativeSelect
            id="decisions-priority"
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
          >
            <option value="">{t("workQueue.decisions.filters.all")}</option>
            {workPriorities.map((value) => (
              <option key={value} value={value}>
                {workPriorityName(t, value)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </FieldGroup>
      {reviews.isPending ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} className="h-72 rounded-2xl" />
          ))}
        </div>
      ) : items.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {items.map((item) => {
            const actions = decisionActions(t, item);
            const canRelease = canReleaseDecision(item, can);
            return (
              <Card key={item.id} className="min-w-0">
                <CardHeader>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-col gap-2">
                      <div className="flex flex-wrap gap-2">
                        <Badge
                          variant={
                            ["high", "urgent"].includes(item.priority)
                              ? "destructive"
                              : item.priority === "low"
                                ? "secondary"
                                : "warning"
                          }
                        >
                          {priorityLabel(t, item.priority).label}
                        </Badge>
                        <Badge
                          variant={
                            item.status === "resolved" ? "success" : "outline"
                          }
                        >
                          {reviewStatusLabel(t, item.status).label}
                        </Badge>
                      </div>
                      <CardTitle className="text-lg break-words">
                        <Link
                          className="text-primary hover:underline"
                          href={`/cases/${item.case_id}`}
                        >
                          {item.case_reference}
                        </Link>{" "}
                        — {item.case_title}
                      </CardTitle>
                      <CardDescription className="break-words">
                        {item.reason}
                      </CardDescription>
                    </div>
                    <ShieldAlert className="size-6 shrink-0 text-warning" />
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-4">
                  {item.evidence.map((evidence) => (
                    <div
                      key={evidence.id}
                      className="min-w-0 rounded-xl border bg-muted/30 p-3"
                    >
                      <p className="font-medium break-words">
                        {evidence.title}
                      </p>
                      <p className="mt-1 text-sm break-words text-muted-foreground">
                        {evidence.explanation}
                      </p>
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t("workQueue.decisions.evidenceLine", {
                          result: validationLabel(t, evidence.result).label,
                          percent: Math.round(evidence.confidence * 100),
                        })}
                      </p>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <UserCheck className="size-4 shrink-0" />
                    {item.assigned_name || t("workQueue.unassigned")}
                    {item.due_at && (
                      <>
                        <Clock3 className="ml-2 size-4 shrink-0" />
                        {t("workQueue.decisions.dueBefore", {
                          date: new Date(item.due_at).toLocaleDateString(
                            locale,
                          ),
                        })}
                      </>
                    )}
                  </div>
                  {item.status !== "resolved" ? (
                    <>
                      <Separator />
                      {canAssign && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input
                            aria-label={t("workQueue.decisions.dueDateLabel", {
                              reference: item.case_reference,
                            })}
                            title={t("workQueue.decisions.dueDateTitle")}
                            type="date"
                            className="min-w-0"
                            value={dueDates[item.id] || ""}
                            onChange={(event) =>
                              setDueDates({
                                ...dueDates,
                                [item.id]: event.target.value,
                              })
                            }
                          />
                          <NativeSelect
                            aria-label={t("workQueue.decisions.assignLabel", {
                              reference: item.case_reference,
                            })}
                            value={item.assigned_to || ""}
                            disabled={assign.isPending}
                            onChange={(event) =>
                              event.target.value &&
                              assign.mutate({
                                reviewId: item.id,
                                userId: event.target.value,
                              })
                            }
                          >
                            <option value="">
                              {t("workQueue.decisions.assignTo")}
                            </option>
                            {users.data?.map((user) => (
                              <option key={user.id} value={user.id}>
                                {user.full_name}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                      )}
                      {canPrioritise && (
                        <NativeSelect
                          aria-label={t("workQueue.decisions.priorityOf", {
                            reference: item.case_reference,
                          })}
                          value={item.priority}
                          disabled={changePriority.isPending}
                          onChange={(event) =>
                            changePriority.mutate({
                              id: item.id,
                              value: event.target.value,
                            })
                          }
                        >
                          {workPriorities.map((value) => (
                            <option key={value} value={value}>
                              {workPriorityChoice(t, value)}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                      {(actions.claim || actions.decide || canRelease) && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {actions.claim && (
                            <Button
                              variant="outline"
                              disabled={claim.isPending}
                              onClick={() => claim.mutate(item.id)}
                            >
                              <UserCheck data-icon="inline-start" />
                              {t("workQueue.take")}
                            </Button>
                          )}
                          {actions.decide && (
                            <Button
                              onClick={() => {
                                resolve.reset();
                                setDeciding(item);
                                setDecision("approved");
                              }}
                            >
                              <CheckCircle2 data-icon="inline-start" />
                              {t("workQueue.decisions.decide")}
                            </Button>
                          )}
                          {canRelease && (
                            <Button
                              variant="outline"
                              title={t("workQueue.decisions.releaseTitle")}
                              disabled={release.isPending}
                              onClick={() => release.mutate(item.id)}
                            >
                              <Undo2 data-icon="inline-start" />
                              {t("workQueue.release")}
                            </Button>
                          )}
                        </div>
                      )}
                      {actions.hint && (
                        <p className="text-sm text-muted-foreground">
                          {actions.hint}
                        </p>
                      )}
                    </>
                  ) : (
                    <Alert>
                      <AlertDescription className="break-words">
                        <strong>
                          {item.decision === "approved"
                            ? t("workQueue.decisions.outcome.approved")
                            : item.decision === "rejected"
                              ? t("workQueue.decisions.outcome.rejected")
                              : t("workQueue.decisions.outcome.other")}
                        </strong>
                        {item.comment ? ` — ${item.comment}` : ""}
                      </AlertDescription>
                    </Alert>
                  )}
                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="self-start"
                  >
                    <Link href={`/cases/${item.case_id}`}>
                      <Eye data-icon="inline-start" />
                      {t("workQueue.decisions.viewCase")}
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckCircle2 />
            </EmptyMedia>
            <EmptyTitle>
              {filtered
                ? t("workQueue.decisions.empty.filteredTitle")
                : t("workQueue.decisions.empty.title")}
            </EmptyTitle>
            <EmptyDescription>
              {filtered
                ? t("workQueue.decisions.empty.filteredDescription")
                : t("workQueue.decisions.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <Dialog
        open={Boolean(deciding)}
        onOpenChange={(open) => !open && setDeciding(undefined)}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader className="min-w-0">
            <DialogTitle className="break-words">
              {t("workQueue.decisions.dialog.title", {
                reference: deciding?.case_reference ?? "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("workQueue.decisions.dialog.description")}
            </DialogDescription>
          </DialogHeader>
          {resolve.error && (
            <Alert variant="destructive" className="min-w-0">
              <AlertDescription>{resolve.error.message}</AlertDescription>
            </Alert>
          )}
          <FieldGroup className="min-w-0">
            <Field>
              <FieldLabel htmlFor="decision-choice">
                {t("workQueue.decisions.dialog.decision")}
              </FieldLabel>
              <NativeSelect
                id="decision-choice"
                value={decision}
                onChange={(event) =>
                  setDecision(event.target.value as "approved" | "rejected")
                }
              >
                <option value="approved">
                  {t("workQueue.decisions.dialog.approve")}
                </option>
                <option value="rejected">
                  {t("workQueue.decisions.dialog.reject")}
                </option>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="decision-comment">
                {t("workQueue.decisions.dialog.justification")}
              </FieldLabel>
              <Textarea
                id="decision-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder={t(
                  "workQueue.decisions.dialog.justificationPlaceholder",
                )}
              />
            </Field>
            {decision === "approved" ? (
              <Field orientation="horizontal" className="rounded-xl border p-4">
                <FieldContent>
                  <FieldLabel htmlFor="notify-sender">
                    {t("workQueue.decisions.dialog.notifySender")}
                  </FieldLabel>
                  <FieldDescription>
                    {t("workQueue.decisions.dialog.notifyApprovalHint")}
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="notify-sender"
                  aria-label={t("workQueue.decisions.dialog.notifySender")}
                  checked={notifySender}
                  onCheckedChange={setNotifySender}
                />
              </Field>
            ) : (
              <div className="flex flex-col gap-3 rounded-xl border p-4">
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldLabel htmlFor="notify-rejection">
                      {t("workQueue.decisions.dialog.notifySender")}
                    </FieldLabel>
                    <FieldDescription>
                      {t("workQueue.decisions.dialog.notifyRejectionHint")}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id="notify-rejection"
                    aria-label={t(
                      "workQueue.decisions.dialog.notifyRejectionLabel",
                    )}
                    checked={notifyRejection}
                    onCheckedChange={setNotifyRejection}
                  />
                </Field>
                {notifyRejection && (
                  <Field>
                    <FieldLabel htmlFor="sender-message">
                      {t("workQueue.decisions.dialog.senderMessage")}
                    </FieldLabel>
                    <Textarea
                      id="sender-message"
                      value={senderMessage}
                      onChange={(event) => setSenderMessage(event.target.value)}
                      placeholder={t(
                        "workQueue.decisions.dialog.senderMessagePlaceholder",
                      )}
                    />
                    <FieldDescription>
                      {t("workQueue.decisions.dialog.senderMessageHint")}
                    </FieldDescription>
                  </Field>
                )}
              </div>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button
              disabled={
                resolve.isPending ||
                comment.trim().length < 3 ||
                (decision === "rejected" &&
                  notifyRejection &&
                  senderMessage.trim().length < 3)
              }
              onClick={() => resolve.mutate()}
            >
              {t("workQueue.decisions.dialog.submit")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
