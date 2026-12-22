"use client";

import { useTranslations } from "use-intl";

import { MailPilotMark } from "@/components/mailpilot-mark";

/** The frame shared by the screens seen before any session: sign-in and first run. */
export function AuthScreen({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  return (
    <div className="fixed inset-0 z-50 grid min-h-screen grid-cols-[minmax(0,1.1fr)_minmax(420px,.9fr)] overflow-y-auto bg-[#08182d] max-lg:grid-cols-1">
      <section className="relative flex overflow-hidden p-12 text-white max-lg:hidden">
        <div className="absolute -left-24 top-16 size-96 rounded-full bg-blue-500/20 blur-3xl" />
        <div className="absolute bottom-0 right-0 size-[30rem] rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="relative z-10 flex max-w-2xl flex-col justify-between">
          <div className="flex items-center gap-3">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 to-blue-600 text-white shadow-lg shadow-blue-500/30 ring-1 ring-white/20">
              <MailPilotMark className="size-8" />
            </div>
            <div>
              <p className="font-bold">MailPilot</p>
              <p className="text-xs uppercase tracking-[.16em] text-blue-200">
                {t("login.tagline")}
              </p>
            </div>
          </div>
          <div>
            <p className="mb-5 text-xs font-bold uppercase tracking-[.18em] text-blue-300">
              {t("login.eyebrow")}
            </p>
            <h1 className="max-w-xl text-5xl font-semibold leading-[1.08] tracking-[-.045em]">
              {t("login.headline")}
            </h1>
            <p className="mt-6 max-w-lg text-lg leading-relaxed text-slate-300">
              {t("login.pitch")}
            </p>
          </div>
          <span />
        </div>
      </section>
      <section className="flex flex-col items-center justify-center gap-6 bg-background p-6">
        <div className="flex items-center gap-2 lg:hidden">
          <div className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-white">
            <MailPilotMark className="size-6" />
          </div>
          <p className="font-bold">MailPilot</p>
        </div>
        {children}
      </section>
    </div>
  );
}
