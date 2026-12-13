import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteMemoryPostgres } from "./postgres-primary-route-fixture";

let dbDir = "";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("pg");
  vi.resetModules();
  if (dbDir) rmSync(dbDir, { recursive: true, force: true });
});

describe.each(["file", "postgres"] as const)("remote SSO account binding (%s)", (store) => {
  async function setup(provider: "institution" | "orcid" = "institution") {
    vi.resetModules();
    dbDir = mkdtempSync(path.join(tmpdir(), "sena-sso-account-binding-"));
    vi.stubEnv("SENA_ENTERPRISE_DB_DIR", dbDir);
    vi.stubEnv("SENA_ENTERPRISE_STATE_STORE", store);
    if (store === "postgres") {
      const pg = new RouteMemoryPostgres();
      vi.stubEnv("SENA_ENTERPRISE_POSTGRES_URL", "postgres://synthetic:fixture@localhost/sena_test");
      vi.doMock("pg", () => ({ Pool: class {
        async query(sql: string, values: unknown[] = []) { return pg.query(sql, values); }
        async end() {}
      } }));
    }
    for (const [key, value] of Object.entries({
      CLIENT_ID: "synthetic-client",
      CLIENT_SECRET: "synthetic-test-client-secret",
      ISSUER: "https://idp.synthetic.test",
      AUTHORIZATION_URL: "https://idp.synthetic.test/authorize",
      TOKEN_URL: "https://idp.synthetic.test/token",
      USERINFO_URL: "https://idp.synthetic.test/userinfo",
      JWKS_URL: "https://idp.synthetic.test/jwks"
    })) vi.stubEnv(`SENA_SSO_${provider.toUpperCase()}_${key}`, value);
    const registration = await import("../enterprise/auth-registration");
    const sso = await import("../enterprise/auth-sso");
    const owner = await registration.registerEnterpriseUserAsync({
      name: "Existing Owner", email: "owner@synthetic.test", password: "sena-secure-123",
      organization: "Synthetic", plan: "lab"
    });
    async function begin(profile: Record<string, unknown>, inviteCode?: string, redirectTo?: string) {
      const authorization = await sso.createEnterpriseSsoAuthorizationAsync({
        provider, baseUrl: "https://sena.synthetic.test", inviteCode, redirectTo
      });
      vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => {
        if (String(url) === "https://idp.synthetic.test/token") {
          return Response.json({ access_token: "synthetic-access-token" });
        }
        if (String(url) === "https://idp.synthetic.test/userinfo") return Response.json(profile);
        throw new Error("Unexpected synthetic SSO request.");
      }));
      return {
        provider, baseUrl: "https://sena.synthetic.test", code: "synthetic-code",
        state: new URL(authorization.authorizationUrl).searchParams.get("state")!
      };
    }
    async function callback(profile: Record<string, unknown>, inviteCode?: string) {
      return sso.completeEnterpriseSsoCallbackAsync(await begin(profile, inviteCode));
    }
    async function callbackRoute(profile: Record<string, unknown>, redirectTo: string) {
      const callbackInput = await begin(profile, undefined, redirectTo);
      const params = new URLSearchParams({ provider, code: callbackInput.code, state: callbackInput.state });
      const route = await import("../../../app/api/auth/sso/callback/route");
      return route.GET(new Request(`https://sena.synthetic.test/api/auth/sso/callback?${params}`));
    }
    return { owner, registration, sso, callback, callbackRoute };
  }

  it.each([false, undefined, "true"])("rejects email takeover when email_verified is %s", async (emailVerified) => {
    const { owner, callback } = await setup();
    await expect(callback({
      sub: "unrelated-provider-subject", email: owner.context.user.email, email_verified: emailVerified
    })).rejects.toMatchObject({ code: "sso_email_unverified" });
  });

  it("does not use preferred_username as proof of email ownership", async () => {
    const { owner, callback } = await setup();
    await expect(callback({
      sub: "unrelated-provider-subject", preferred_username: owner.context.user.email, email_verified: true
    })).rejects.toMatchObject({ code: "sso_email_unverified" });
  });

  it("keeps an existing provider subject on its original account after a profile email change", async () => {
    const { owner, registration, sso, callback } = await setup();
    await sso.ssoEnterpriseUserAsync({
      provider: "institution", subject: "linked-provider-subject", email: owner.context.user.email
    });
    await registration.registerEnterpriseUserAsync({
      name: "Other Account", email: "changed@synthetic.test", password: "sena-secure-123",
      organization: "Other Synthetic"
    });
    const result = await callback({
      sub: "linked-provider-subject", email: "changed@synthetic.test", email_verified: true
    });
    expect(result.context.user.id).toBe(owner.context.user.id);
    expect(result.context.user.email).toBe(owner.context.user.email);
    expect(result.context.teams[0].id).toBe(owner.context.teams[0].id);
  });

  it("allows an already linked provider subject to sign in without an email claim", async () => {
    const { owner, sso, callback } = await setup();
    await sso.ssoEnterpriseUserAsync({
      provider: "institution", subject: "linked-provider-subject", email: owner.context.user.email
    });
    const result = await callback({ sub: "linked-provider-subject" });
    expect(result.context.user.id).toBe(owner.context.user.id);
  });

  it("preserves a linked ORCID subject when its profile omits email", async () => {
    const { owner, sso, callback } = await setup("orcid");
    await sso.ssoEnterpriseUserAsync({
      provider: "orcid", subject: "0000-0001-2345-6789", email: owner.context.user.email
    });
    const result = await callback({ sub: "0000-0001-2345-6789" });
    expect(result.context.user.id).toBe(owner.context.user.id);
  });

  it("does not redeem invitations for a linked subject without a verified email claim", async () => {
    const { owner, registration, sso, callback } = await setup();
    await sso.ssoEnterpriseUserAsync({
      provider: "institution", subject: "linked-provider-subject", email: owner.context.user.email
    });
    const invitingOwner = await registration.registerEnterpriseUserAsync({
      name: "Inviting Owner", email: "inviter@synthetic.test", password: "sena-secure-123",
      organization: "Inviting Synthetic"
    });
    const invitations = await import("../enterprise/auth-invitations");
    const invite = await invitations.createEnterpriseInvitationAsync(invitingOwner.context, {
      teamId: invitingOwner.context.teams[0].id, email: owner.context.user.email, role: "pi"
    });
    await expect(callback({ sub: "linked-provider-subject" }, invite.inviteCode))
      .rejects.toMatchObject({ code: "sso_email_unverified" });
  });

  it("fails closed when a provider subject is already linked to multiple accounts", async () => {
    const { owner, registration, callback } = await setup();
    const other = await registration.registerEnterpriseUserAsync({
      name: "Other Account", email: "other@synthetic.test", password: "sena-secure-123",
      organization: "Other Synthetic"
    });
    const state = await import("../enterprise/state");
    await state.mutateEnterpriseStateAtomically((db) => {
      for (const user of db.users.filter((candidate) => [owner.context.user.id, other.context.user.id].includes(candidate.id))) {
        user.ssoIdentities.push({ provider: "institution", subject: "duplicate-subject", linkedAt: new Date().toISOString() });
      }
    });
    await expect(callback({ sub: "duplicate-subject", email: owner.context.user.email, email_verified: true }))
      .rejects.toMatchObject({ code: "sso_identity_conflict" });
  });

  it("allows a verified email to link an unlinked provider subject to its account", async () => {
    const { owner, callback } = await setup();
    const result = await callback({
      sub: "verified-provider-subject", email: owner.context.user.email, email_verified: true
    });
    expect(result.context.user.id).toBe(owner.context.user.id);
    expect(result.context.user.ssoIdentities).toContainEqual(expect.objectContaining({
      provider: "institution", subject: "verified-provider-subject"
    }));
  });

  it.each(["/\\attacker.example/path", "/\t/attacker.example/path", "//attacker.example/path", "https://attacker.example/path"])(
    "keeps the callback Location on the application origin for unsafe redirect %s", async (redirectTo) => {
      const { owner, callbackRoute } = await setup();
      const response = await callbackRoute({
        sub: "verified-provider-subject", email: owner.context.user.email, email_verified: true
      }, redirectTo);
      expect(response.status).toBe(307);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin).toBe("https://sena.synthetic.test");
      expect(location.pathname).toBe("/workspace/sena");
    }
  );

  it.each(["/workspace/sena?rail=sets#current", "/%5cattacker.example/path", "/%2f%2fattacker.example/path"])(
    "retains safe same-origin redirects and encoded paths %s", async (redirectTo) => {
      const { owner, callbackRoute } = await setup();
      const response = await callbackRoute({
        sub: "verified-provider-subject", email: owner.context.user.email, email_verified: true
      }, redirectTo);
      expect(response.status).toBe(307);
      const location = new URL(response.headers.get("location")!);
      expect(location.origin).toBe("https://sena.synthetic.test");
      expect(`${location.pathname}${location.search}${location.hash}`).toBe(redirectTo);
    }
  );
});
