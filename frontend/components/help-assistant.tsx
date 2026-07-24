"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bot, Send, Sparkles, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { FormEvent, useRef, useState } from "react";
import { apiJson } from "@/app/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Reply = {
  answer: string;
  steps: string[];
  limits: string;
  warning: string | null;
  follow_up: string;
  sources: string[];
  topic: string;
  page_title: string;
};

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  topic?: string;
  reply?: Reply;
};

const pageTitles: Record<string, string> = {
  "/dashboard": "Tableau de bord",
  "/cases": "Dossiers",
  "/reviews": "File de revue",
  "/exceptions": "Centre des exceptions",
  "/sandbox": "Sandbox de traitement",
  "/case-types": "Types de dossier",
  "/catalog": "Catalogue de types de dossiers",
  "/mailboxes": "Boîtes e-mail",
  "/procedures": "Procédures internes",
  "/templates": "Templates Office",
  "/users": "Utilisateurs et rôles",
  "/audit": "Journal d’audit",
  "/settings": "Paramètres",
};

function pageTitle(pathname: string) {
  if (/^\/cases\/[^/]+$/.test(pathname)) return "Détail du dossier";
  if (/^\/case-types\/[^/]+$/.test(pathname)) return "Type de dossier";
  if (/^\/templates\/[^/]+$/.test(pathname)) return "Template Office";
  return pageTitles[pathname] || "MailPilot";
}

function allowedScreenContext(pathname: string) {
  const context = document.querySelector<HTMLElement>("[data-help-context]");
  const selectedCount = Number(context?.dataset.helpSelectedCount);
  return {
    page_title: pageTitle(pathname),
    active_section: context?.dataset.helpActiveSection || undefined,
    status: context?.dataset.helpStatus || undefined,
    error_code: context?.dataset.helpErrorCode || undefined,
    has_error: context?.dataset.helpHasError === "true" || undefined,
    selected_count:
      Number.isInteger(selectedCount) && selectedCount >= 0
        ? selectedCount
        : undefined,
  };
}

export function HelpAssistant() {
  const pathname = usePathname();
  const nextId = useRef(0);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const hidden = pathname === "/login" || pathname.startsWith("/portal/");
  const suggestions = useQuery({
    queryKey: ["help-suggestions", pathname],
    queryFn: () =>
      apiJson<{ items: string[] }>(
        `/api/v1/help/suggestions?page_context=${encodeURIComponent(pathname)}`,
      ),
    enabled: open && !hidden,
  });

  if (hidden) return null;

  async function ask(value: string) {
    const question = value.trim();
    if (question.length < 2 || pending) return;
    const history = messages.slice(-6).map(({ role, content, topic }) => ({
      role,
      content,
      topic,
    }));
    setMessages((current) => [
      ...current,
      { id: nextId.current++, role: "user", content: question },
    ]);
    setPending(true);
    setError("");
    try {
      const reply = await apiJson<Reply>("/api/v1/help/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: question,
          page_context: pathname,
          history,
          screen_context: allowedScreenContext(pathname),
        }),
      });
      setMessages((current) => [
        ...current,
        {
          id: nextId.current++,
          role: "assistant",
          content: reply.answer,
          topic: reply.topic,
          reply,
        },
      ]);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "L’aide est momentanément indisponible.",
      );
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const question = message;
    setMessage("");
    void ask(question);
  }

  return (
    <>
      {!open && (
        <Button
          className="fixed bottom-5 right-5 z-50 size-14 rounded-full shadow-lg"
          onClick={() => setOpen(true)}
          aria-label="Ouvrir l’assistant d’aide"
        >
          <Sparkles className="size-5" />
        </Button>
      )}
      {open && (
        <aside
          className="fixed bottom-5 right-5 z-50 flex h-[min(42rem,calc(100vh-2.5rem))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border bg-white shadow-2xl"
          aria-label="Assistant MailPilot"
        >
          <header className="flex items-center gap-3 bg-[#0b1f3a] px-5 py-4 text-white">
            <Bot className="size-5" />
            <div className="flex-1">
              <p className="font-semibold">Assistant MailPilot</p>
              <p className="text-xs text-blue-100">
                Aide pour {pageTitle(pathname)} · lecture seule
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="text-white hover:bg-white/10 hover:text-white"
              onClick={() => setOpen(false)}
              aria-label="Fermer"
            >
              <X />
            </Button>
          </header>
          <div
            className="flex-1 space-y-4 overflow-y-auto p-4"
            role="log"
            aria-live="polite"
          >
            {messages.length === 0 && (
              <>
                <p className="text-sm text-muted-foreground">
                  Décrivez ce qui vous bloque. Je vous guiderai étape par étape
                  sans modifier vos données.
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.data?.items.map((item) => (
                    <Button
                      key={item}
                      variant="outline"
                      size="sm"
                      className="h-auto whitespace-normal text-left"
                      onClick={() => void ask(item)}
                    >
                      {item}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {messages.map((item) =>
              item.role === "user" ? (
                <p
                  key={item.id}
                  className="ml-8 rounded-xl bg-blue-600 px-4 py-3 text-sm text-white"
                >
                  {item.content}
                </p>
              ) : (
                <article
                  key={item.id}
                  className="mr-4 space-y-3 rounded-xl bg-slate-50 p-4 text-sm"
                >
                  <p className="font-medium">{item.reply?.answer}</p>
                  {item.reply && item.reply.steps.length > 0 && (
                    <ol className="list-decimal space-y-1 pl-5">
                      {item.reply.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  )}
                  {item.reply?.warning && (
                    <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <p>
                        <strong>Attention :</strong> {item.reply.warning}
                      </p>
                    </div>
                  )}
                  {item.reply && (
                    <>
                      <p className="text-xs text-muted-foreground">
                        <strong>À savoir :</strong> {item.reply.limits}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Sources : {item.reply.sources.join(" · ")}
                      </p>
                      {item.reply.follow_up && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-auto whitespace-normal px-0 text-left text-primary"
                          onClick={() =>
                            void ask("Oui, expliquez-moi la suite.")
                          }
                        >
                          {item.reply.follow_up}
                        </Button>
                      )}
                    </>
                  )}
                </article>
              ),
            )}
            {pending && (
              <p className="text-sm text-muted-foreground">
                Je consulte l’aide produit…
              </p>
            )}
            {error && (
              <div
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                role="alert"
              >
                <p className="font-medium">Je n’arrive pas à répondre.</p>
                <p className="mt-1">{error}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1 px-0 text-red-900"
                  onClick={() => setError("")}
                >
                  Fermer ce message
                </Button>
              </div>
            )}
          </div>
          <form onSubmit={submit} className="flex gap-2 border-t p-3">
            <Input
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Décrivez ce qui vous bloque…"
              maxLength={1200}
              aria-label="Votre question"
            />
            <Button
              type="submit"
              size="icon"
              disabled={pending || message.trim().length < 2}
              aria-label="Envoyer"
            >
              <Send />
            </Button>
          </form>
        </aside>
      )}
    </>
  );
}
