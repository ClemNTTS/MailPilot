import { redirect } from "next/navigation";

import { workHref } from "@/lib/work";

/** « À valider » is now the « Décisions à prendre » tab of « À traiter ». */
export default async function ReviewsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(workHref("decisions", await searchParams));
}
