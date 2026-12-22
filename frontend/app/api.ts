import { type ServerTexts, translated } from "@/lib/server-text";

// The server words its errors in French. For another language, the screens' own wording:
// by code and exact sentence when a code covers several, else by code alone. An error
// without one falls back to the server's message.
let errorMessages: Record<string, string> = {};

export function setErrorMessages(messages: Record<string, string>) {
  errorMessages = messages;
}

// The server also writes sentences of its own in its answers, in French: the reason of a
// decision, a line of the activity log. For another language, a translator that looks
// them up; none leaves the answers as they come.
let serverTexts: ServerTexts | null = null;

export function setServerTexts(say: ServerTexts | null) {
  serverTexts = say;
}

export async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const headers = new Headers(init?.headers);
  if (
    !["GET", "HEAD", "OPTIONS"].includes(method) &&
    typeof document !== "undefined"
  ) {
    const token = document.cookie
      .split("; ")
      .find((item) => item.startsWith("csrf_token="))
      ?.split("=")[1];
    if (token) headers.set("x-csrf-token", decodeURIComponent(token));
  }
  let response = await fetch(url, { ...init, headers, credentials: "include" });
  if (response.status === 401) {
    const refreshed = await fetch("/api/v1/auth/refresh", {
      method: "POST",
      credentials: "include",
    });
    if (refreshed.ok)
      response = await fetch(url, { ...init, headers, credentials: "include" });
  }
  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== "undefined" &&
      // Screens seen without a session ask who is there too; they stay where they are.
      !["/login", "/setup"].includes(window.location.pathname)
    ) {
      window.location.assign(
        `/login?next=${encodeURIComponent(window.location.pathname)}`,
      );
    }
    const body = await response.json().catch(() => ({}));
    // A sentence the server composed (a name, a count) is looked up before the wording
    // of its code, which can only be general.
    const said =
      serverTexts && body.message ? serverTexts(body.message) : body.message;
    throw new Error(
      errorMessages[`${body.code}|${body.message}`] ||
        (said !== body.message ? said : "") ||
        errorMessages[body.code] ||
        body.message ||
        errorMessages.generic ||
        "Une erreur est survenue.",
    );
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json()) as T;
  return serverTexts ? translated(body, serverTexts) : body;
}

export async function apiList<T>(url: string): Promise<T[]> {
  const body = await apiJson<unknown>(url);
  if (Array.isArray(body)) return body as T[];
  if (
    body &&
    typeof body === "object" &&
    Array.isArray((body as { items?: unknown }).items)
  )
    return (body as { items: T[] }).items;
  return [];
}
