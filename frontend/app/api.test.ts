import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { api, apiJson, apiList, apiUrl } from "./api";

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

describe("calls typed by the contract", () => {
  function answering(body: unknown, status = 200) {
    const fetchMock = vi.fn(
      async (..._: [string, RequestInit?]) =>
        new Response(status === 204 ? null : JSON.stringify(body), { status }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("fills the braces of a route and appends its query", () => {
    expect(apiUrl("/api/v1/cases/{case_id}", { case_id: "a/b" })).toBe(
      "/api/v1/cases/a%2Fb",
    );
    expect(
      apiUrl("/api/v1/cases", undefined, {
        page: 2,
        q: "été",
        status: ["new", "done"],
        mailbox_id: undefined,
      }),
    ).toBe("/api/v1/cases?page=2&q=%C3%A9t%C3%A9&status=new&status=done");
    // An id that never came must not become the word « undefined » in an address.
    expect(() => apiUrl("/api/v1/cases/{case_id}", {})).toThrow("case_id");
  });

  it("answers what the contract declares for the route", async () => {
    answering({ cases: 0, demo: { state: "idle", detail: null } });
    const checklist = await api.get("/api/v1/setup/checklist");
    expectTypeOf(checklist.cases).toEqualTypeOf<number>();
    expectTypeOf(checklist.demo.state).toEqualTypeOf<
      "idle" | "running" | "done" | "failed" | "removed"
    >();
    expect(checklist.cases).toBe(0);
  });

  it("sends the body as JSON, with the method and the anti-forgery token", async () => {
    const fetchMock = answering({
      state: "removed",
      detail: null,
      removed: {},
    });
    vi.stubGlobal("document", { cookie: "csrf_token=abc" });
    await api.post("/api/v1/demo/mailbox", { body: { case_type_id: "t1" } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/demo/mailbox");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe('{"case_type_id":"t1"}');
    expect(new Headers(init?.headers).get("x-csrf-token")).toBe("abc");
    expect(new Headers(init?.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  it("refuses at compile time what the contract does not have", () => {
    // Only checked by the compiler: nothing is called.
    const never = () => {
      // @ts-expect-error no such route
      void api.get("/api/v1/nowhere");
      // @ts-expect-error this route has no DELETE
      void api.delete("/api/v1/setup/checklist");
      // @ts-expect-error the id of the case is required
      void api.get("/api/v1/cases/{case_id}");
      // @ts-expect-error not a field of this body
      void api.post("/api/v1/demo/mailbox", { body: { case_type: "t1" } });
    };
    expect(never).toBeTypeOf("function");
  });
});
