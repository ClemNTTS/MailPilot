import { redirect } from "next/navigation";

import { workHref } from "@/lib/work";

/** « Incidents » is now the « Problèmes à régler » tab of « À traiter ». */
export default async function ExceptionsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(workHref("problems", await searchParams));
}
