"use client";

import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Bot, Send, Sparkles, X } from "lucide-react";
import { FormEvent, useState } from "react";
import { apiJson } from "@/app/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Reply = { answer: string; steps: string[]; limits: string; sources: string[] };

export function HelpAssistant() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [pending, setPending] = useState(false);
  const hidden = pathname === "/login" || pathname.startsWith("/portal/");
  const suggestions = useQuery({ queryKey: ["help-suggestions", pathname], queryFn: () => apiJson<{ items: string[] }>(`/api/v1/help/suggestions?page_context=${encodeURIComponent(pathname)}`), enabled: open && !hidden });
  if (hidden) return null;
  async function ask(value: string) {
    if (value.trim().length < 2) return;
    setPending(true); setReply(null);
    try { setReply(await apiJson<Reply>("/api/v1/help/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: value, page_context: pathname }) })); }
    finally { setPending(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); const question = message; setMessage(""); void ask(question); }
  return <>
    <Button className="fixed bottom-5 right-5 z-50 size-14 rounded-full shadow-lg" onClick={() => setOpen(true)} aria-label="Ouvrir l’assistant d’aide"><Sparkles className="size-5" /></Button>
    {open && <aside className="fixed bottom-5 right-5 z-50 flex h-[min(42rem,calc(100vh-2.5rem))] w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border bg-white shadow-2xl" aria-label="Assistant MailPilot">
      <header className="flex items-center gap-3 bg-[#0b1f3a] px-5 py-4 text-white"><Bot className="size-5" /><div className="flex-1"><p className="font-semibold">Assistant MailPilot</p><p className="text-xs text-blue-100">Guide produit, sans modification de données</p></div><Button variant="ghost" size="icon" className="text-white hover:bg-white/10 hover:text-white" onClick={() => setOpen(false)} aria-label="Fermer"><X /></Button></header>
      <div className="flex-1 space-y-4 overflow-y-auto p-4"><p className="text-sm text-muted-foreground">Posez une question du type « Comment faire pour… ? ».</p>
        {!reply && <div className="flex flex-wrap gap-2">{suggestions.data?.items.map((item) => <Button key={item} variant="outline" size="sm" className="h-auto whitespace-normal text-left" onClick={() => void ask(item)}>{item}</Button>)}</div>}
        {pending && <p className="text-sm text-muted-foreground">Je consulte l’aide produit…</p>}
        {reply && <article className="space-y-3 rounded-xl bg-slate-50 p-4 text-sm"><p className="font-medium">{reply.answer}</p>{reply.steps.length > 0 && <ol className="list-decimal space-y-1 pl-5">{reply.steps.map((step) => <li key={step}>{step}</li>)}</ol>}<p className="text-xs text-muted-foreground"><strong>À savoir :</strong> {reply.limits}</p><p className="text-xs text-muted-foreground">Sources : {reply.sources.join(" · ")}</p></article>}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t p-3"><Input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Comment faire pour…" maxLength={1200} /><Button type="submit" size="icon" disabled={pending || message.trim().length < 2} aria-label="Envoyer"><Send /></Button></form>
    </aside>}
  </>;
}
