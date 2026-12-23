import type { paths } from "@/lib/api-schema";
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

// --- Calls typed by the contract -------------------------------------------------------
// `api.get("/api/v1/cases/{case_id}", { path: { case_id } })` answers what the server
// declares for that route (lib/api-schema.ts, generated from its OpenAPI contract): the
// screens write no type of their own for an answer, so none can drift from the server.

type Method = "get" | "post" | "put" | "patch" | "delete";
type Operation<P extends keyof paths, M extends Method> =
  paths[P] extends Record<M, infer O> ? O : never;
/** The routes that accept this method. */
type PathFor<M extends Method> = {
  [P in keyof paths]: paths[P] extends Record<M, { responses: unknown }>
    ? P
    : never;
}[keyof paths];
type Success = 200 | 201 | 202 | 204;
/** What a route answers when it succeeds; nothing for an answer without JSON. */
export type Answer<O> = O extends { responses: infer R }
  ? {
      [S in keyof R & Success]: R[S] extends {
        content: { "application/json": infer T };
      }
        ? T
        : undefined;
    }[keyof R & Success]
  : never;
type PathParams<O> = O extends { parameters: { path: infer X } } ? X : never;
type Query<O> = O extends { parameters: { query?: infer Q } }
  ? NonNullable<Q>
  : never;
type Body<O> = O extends { requestBody?: { content: infer C } }
  ? C extends { "application/json": infer B }
    ? B
    : FormData
  : never;
type Options<O> = {
  query?: Query<O> | URLSearchParams;
  body?: Body<O>;
  signal?: AbortSignal;
} & ([PathParams<O>] extends [never]
  ? { path?: never }
  : { path: PathParams<O> });
type Arguments<O> = [PathParams<O>] extends [never]
  ? [options?: Options<O>]
  : [options: Options<O>];

/** The address of a route: its braces filled, its query appended. */
export function apiUrl(
  route: string,
  path?: Record<string, unknown>,
  query?: Record<string, unknown> | URLSearchParams,
): string {
  const filled = route.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = path?.[name];
    if (value === undefined || value === null || value === "")
      throw new Error(`Missing ${name} for ${route}`);
    return encodeURIComponent(String(value));
  });
  const search =
    query instanceof URLSearchParams ? query : new URLSearchParams();
  if (query && !(query instanceof URLSearchParams))
    for (const [name, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      for (const one of Array.isArray(value) ? value : [value])
        search.append(name, String(one));
    }
  const tail = search.toString();
  return tail ? `${filled}?${tail}` : filled;
}

function caller<M extends Method>(method: M) {
  return <P extends PathFor<M>>(
    route: P,
    ...[options]: Arguments<Operation<P, M>>
  ): Promise<Answer<Operation<P, M>>> => {
    const { path, query, body, signal } = (options ?? {}) as {
      path?: Record<string, unknown>;
      query?: Record<string, unknown> | URLSearchParams;
      body?: unknown;
      signal?: AbortSignal;
    };
    const form = typeof FormData !== "undefined" && body instanceof FormData;
    return apiJson(apiUrl(route, path, query), {
      method: method.toUpperCase(),
      signal,
      ...(body === undefined
        ? {}
        : form
          ? { body: body as FormData }
          : {
              body: JSON.stringify(body),
              headers: { "content-type": "application/json" },
            }),
    });
  };
}

export const api = {
  get: caller("get"),
  post: caller("post"),
  put: caller("put"),
  patch: caller("patch"),
  delete: caller("delete"),
};
