import "./styles.css";
import { Geist, Geist_Mono } from "next/font/google";
import { cookies, headers } from "next/headers";

import { AppShell } from "@/components/app-shell";
import { isLocale, localeCookie, localeFromHeader } from "@/lib/i18n";
import { themeBootScript } from "@/lib/themes";
import { Providers } from "./providers";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

export const metadata = {
  title: "MailPilot",
  description: "Traitement intelligent de dossiers e-mail",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The language chosen earlier in this browser, else the browser's own.
  const remembered = (await cookies()).get(localeCookie)?.value;
  const locale = isLocale(remembered)
    ? remembered
    : localeFromHeader((await headers()).get("accept-language"));
  return (
    <html
      lang={locale}
      className={`${geist.variable} ${geistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <Providers locale={locale}>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
