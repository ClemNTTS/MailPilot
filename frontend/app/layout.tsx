import "./styles.css";
import { Geist } from "next/font/google";
import { AppSidebar } from "./app-sidebar";
import { Providers } from "./providers";
import { PageTransition } from "./page-transition";
import { AppBackdrop } from "@/components/app-backdrop";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });

export const metadata = {
  title: "MailPilot",
  description: "Traitement intelligent de dossiers e-mail",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="fr">
      <body className={geist.variable}>
        <Providers>
          <AppSidebar />
          <main className="app-main relative isolate">
            <AppBackdrop />
            <PageTransition>{children}</PageTransition>
          </main>
        </Providers>
      </body>
    </html>
  );
}
