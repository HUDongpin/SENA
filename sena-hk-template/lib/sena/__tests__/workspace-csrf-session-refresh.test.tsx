import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEnterpriseWorkspaceApi } from "../../../components/sena/workspace/use-enterprise-runtime";
import { useEnterpriseRefreshActions, type EnterpriseRefreshActionsOptions } from "../../../components/sena/workspace/use-enterprise-refresh-actions";
import { logoutEnterpriseSessionAction, saveEnterpriseProjectAction } from "../../../components/sena/workspace/enterprise-actions";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

function token(session: string, expiresAt = new Date(Date.now() + 60_000).toISOString()) {
  return { token: `synthetic-${session}`, sessionId: session, headerName: "x-sena-csrf-token", expiresAt };
}

function mount() {
  let api!: ReturnType<typeof useEnterpriseWorkspaceApi>;
  let refresh!: ReturnType<typeof useEnterpriseRefreshActions>;
  const noop = () => undefined;
  function Harness() {
    api = useEnterpriseWorkspaceApi();
    const options = {
      enterpriseUserPresent: true, activeEnterpriseTeamId: "", enterpriseSessionList: null,
      enterpriseJsonHeaders: api.enterpriseJsonHeaders, resetEnterpriseCsrfToken: api.resetEnterpriseCsrfToken
    };
    refresh = useEnterpriseRefreshActions(new Proxy(options, {
      get: (target, key) => key in target ? target[key as keyof typeof target] : noop
    }) as unknown as EnterpriseRefreshActionsOptions);
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { api, refresh };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("workspace CSRF cache session refresh", () => {
  it("uses the new authenticated session token for save and logout after Refresh", async () => {
    let session = "A";
    let csrfRequests = 0;
    const mutationHeaders: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/auth/csrf") { csrfRequests += 1; return Response.json(token(session)); }
      if (url === "/api/auth/me") return Response.json({ user: { id: session }, teams: [], memberships: [] });
      if (init?.method === "POST") {
        const header = new Headers(init.headers).get("x-sena-csrf-token");
        mutationHeaders.push(header ?? "");
        if (header !== token(session).token) return Response.json({ error: "CSRF token is missing or invalid.", code: "csrf_invalid" }, { status: 403 });
        return Response.json(url === "/api/sena/projects" ? { project: { id: "synthetic-project" } } : {});
      }
      return Response.json({ projects: [] });
    });
    const { api, refresh } = mount();
    expect(await api.enterpriseCsrfHeaders()).toEqual({ "x-sena-csrf-token": "synthetic-A" });
    session = "B";
    await refresh.refreshEnterpriseState();
    await saveEnterpriseProjectAction({ teamId: "synthetic-team", title: "Synthetic", description: "Synthetic", snapshot: {} }, { jsonHeaders: api.enterpriseJsonHeaders });
    await logoutEnterpriseSessionAction({ jsonHeaders: api.enterpriseJsonHeaders });
    expect(mutationHeaders).toEqual(["synthetic-B", "synthetic-B"]);
    expect(csrfRequests).toBe(2);
  });

  it("does not let an old response repopulate the cache after reset", async () => {
    const obsolete = deferred<Response>();
    let requests = 0;
    vi.stubGlobal("fetch", () => ++requests === 1 ? obsolete.promise : Promise.resolve(Response.json(token("B"))));
    const { api } = mount();
    const oldHeaders = api.enterpriseCsrfHeaders();
    api.resetEnterpriseCsrfToken();
    expect(await api.enterpriseCsrfHeaders()).toEqual({ "x-sena-csrf-token": "synthetic-B" });
    obsolete.resolve(Response.json(token("A")));
    await expect(oldHeaders).rejects.toThrow(/session changed/i);
    expect(await api.enterpriseCsrfHeaders()).toEqual({ "x-sena-csrf-token": "synthetic-B" });
    expect(requests).toBe(2);
  });

  it("cancels an obsolete session error without rebinding its consumer", async () => {
    const obsolete = deferred<Response>();
    let requests = 0;
    vi.stubGlobal("fetch", () => ++requests === 1 ? obsolete.promise : Promise.resolve(Response.json(token("B"))));
    const { api } = mount();
    const oldHeaders = api.enterpriseCsrfHeaders();
    api.resetEnterpriseCsrfToken();
    await api.enterpriseCsrfHeaders();
    obsolete.resolve(Response.json({ error: "Old synthetic session expired." }, { status: 401 }));
    await expect(oldHeaders).rejects.toThrow(/session changed/i);
    expect(await api.enterpriseCsrfHeaders()).toEqual({ "x-sena-csrf-token": "synthetic-B" });
    expect(requests).toBe(2);
  });

  it("cancels an old revoke action after Refresh and lets a fresh action use the new session", async () => {
    const obsolete = deferred<Response>();
    let session = "A";
    let csrfRequests = 0;
    const mutations: Array<{ session: string; url: string; header: string | null; body: unknown }> = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/auth/csrf") {
        csrfRequests += 1;
        return csrfRequests === 1 ? obsolete.promise : Response.json(token(session));
      }
      if (url === "/api/auth/me") return Response.json({ user: { id: session }, teams: [], memberships: [] });
      if (init?.method === "DELETE") {
        const header = new Headers(init.headers).get("x-sena-csrf-token");
        mutations.push({ session, url, header, body: JSON.parse(String(init.body)) });
        if (header !== token(session).token) return Response.json({ error: "Invalid synthetic token." }, { status: 403 });
        return Response.json({ revokedCount: 2, remainingSessions: [] });
      }
      return Response.json({});
    });
    const { refresh } = mount();
    const oldMutation = refresh.revokeEnterpriseSession(undefined, "revoke-others");
    session = "B";
    await refresh.refreshEnterpriseState();
    obsolete.resolve(Response.json(token("A")));
    await oldMutation;
    expect(mutations).toEqual([]);
    expect(csrfRequests).toBe(1);

    await refresh.revokeEnterpriseSession(undefined, "revoke-others");
    expect(mutations).toEqual([{
      session: "B", url: "/api/auth/sessions", header: "synthetic-B", body: { action: "revoke-others" }
    }]);
    expect(csrfRequests).toBe(2);
  });

  it("refreshes a cached token after its declared expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T12:00:00.000Z"));
    let requests = 0;
    vi.stubGlobal("fetch", async () => Response.json(++requests === 1
      ? token("A", new Date(Date.now() + 1000).toISOString()) : token("B")));
    const { api } = mount();
    await api.enterpriseCsrfHeaders();
    vi.advanceTimersByTime(1001);
    expect(await api.enterpriseCsrfHeaders()).toEqual({ "x-sena-csrf-token": "synthetic-B" });
    expect(requests).toBe(2);
  });
});
