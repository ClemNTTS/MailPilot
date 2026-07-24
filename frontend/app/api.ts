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
      window.location.pathname !== "/login"
    ) {
      window.location.assign(
        `/login?next=${encodeURIComponent(window.location.pathname)}`,
      );
    }
    const body = await response.json().catch(() => ({}));
    throw new Error(body.message || "Une erreur est survenue.");
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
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
