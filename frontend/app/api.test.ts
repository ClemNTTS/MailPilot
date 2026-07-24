import { afterEach, describe, expect, it, vi } from "vitest";
import { apiJson, apiList } from "./api";

afterEach(() => vi.unstubAllGlobals());
describe("typed API client", () => {
  it("accepts paginated and legacy lists", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [{ id: "1" }],
            page: 1,
            page_size: 25,
            total: 1,
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ id: "2" }]), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiList<{ id: string }>("/cases")).resolves.toEqual([
      { id: "1" },
    ]);
    await expect(apiList<{ id: string }>("/legacy")).resolves.toEqual([
      { id: "2" },
    ]);
  });
  it("refreshes an expired access cookie once", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(apiJson<{ ok: boolean }>("/protected")).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("surfaces normalized errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: "Valeur incorrecte" }), {
          status: 400,
        }),
      ),
    );
    await expect(apiJson("/invalid")).rejects.toThrow("Valeur incorrecte");
  });
  it("adds the CSRF token to mutating requests", async () => {
    document.cookie = "csrf_token=test-token";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await apiJson("/protected", { method: "PATCH", body: "{}" });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("test-token");
  });
});
