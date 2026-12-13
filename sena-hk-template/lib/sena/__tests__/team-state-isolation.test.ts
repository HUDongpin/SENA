import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteMemoryPostgres } from "./postgres-primary-route-fixture";

let dbDir = "";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("pg");
  vi.doUnmock("next/headers");
  vi.resetModules();
  if (dbDir) rmSync(dbDir, { recursive: true, force: true });
});

describe.each(["file", "postgres"] as const)("team-state isolation (%s)", (store) => {
  async function setup() {
    vi.resetModules();
    dbDir = mkdtempSync(path.join(tmpdir(), "sena-team-state-isolation-"));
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
    const registration = await import("../enterprise/auth-registration");
    const state = await import("../enterprise/state");
    const teams = await import("../enterprise/team-memberships");
    const inbox = await import("../enterprise/notifications-delivery");
    const audit = await import("../enterprise/ops-audit");
    const owner = await registration.registerEnterpriseUserAsync({
      name: "Team Owner", email: "owner@synthetic.test", password: "sena-secure-123",
      organization: "Synthetic A", plan: "lab"
    });
    const outsider = await registration.registerEnterpriseUserAsync({
      name: "Unrelated Owner", email: "other@synthetic.test", password: "sena-secure-123",
      organization: "Synthetic B", plan: "lab"
    });
    const viewer = await registration.registerEnterpriseUserAsync({
      name: "Team Viewer", email: "viewer@synthetic.test", password: "sena-secure-123",
      organization: "Synthetic C", plan: "individual"
    });
    const invitations = await import("../enterprise/auth-invitations");
    const invitation = await invitations.createEnterpriseInvitationAsync(owner.context, {
      teamId: owner.context.teams[0].id, email: viewer.context.user.email, role: "viewer"
    });
    await invitations.acceptEnterpriseInvitationAsync(viewer.context, { invitationId: invitation.id });
    const sessions = await import("../enterprise/auth-session");
    const viewerContext = (await sessions.getEnterpriseSessionAsync(viewer.token))!;
    const seeded = await state.mutateEnterpriseStateAtomically((db) => {
      const ownNotification = inbox.queueEnterpriseNotification(db, {
        kind: "auth.password_reset", userId: owner.context.user.id,
        title: "Owner account notice", body: "Owner only"
      });
      const foreignNotification = inbox.queueEnterpriseNotification(db, {
        kind: "auth.password_reset", userId: outsider.context.user.id,
        title: "Unrelated account notice", body: "Unrelated private body"
      });
      audit.appendAudit(db, { event: "auth.logout", userId: outsider.context.user.id, detail: { sessionId: "foreign-session" } });
      const foreignAudit = db.auditLog[0].id;
      audit.appendAudit(db, { event: "project.read", userId: owner.context.user.id,
        teamId: owner.context.teams[0].id, detail: { title: "Own project" } });
      const ownAudit = db.auditLog[0].id;
      return { ownNotification, foreignNotification, foreignAudit, ownAudit };
    });
    return { owner, viewer, viewerContext, teams, seeded };
  }

  it("excludes unrelated account notifications and unscoped audit entries from manager reads", async () => {
    const { owner, teams, seeded } = await setup();
    for (const result of [await teams.listEnterpriseTeamStateAsync(owner.context),
      ...(store === "file" ? [teams.listEnterpriseTeamState(owner.context)] : [])]) {
      expect(result.notifications.map((notice) => notice.id)).toContain(seeded.ownNotification.id);
      expect(result.notifications.map((notice) => notice.id)).not.toContain(seeded.foreignNotification.id);
      expect(result.auditLog.map((entry) => entry.id)).toContain(seeded.ownAudit);
      expect(result.auditLog.map((entry) => entry.id)).not.toContain(seeded.foreignAudit);
    }
  });

  it("does not expose manager audit evidence or another member's account notices through the team API", async () => {
    const { viewer, viewerContext, teams, seeded } = await setup();
    // Retain just the viewer membership to exercise a caller with no manager scope.
    const context = { ...viewerContext,
      memberships: viewerContext.memberships.filter((membership) => membership.role === "viewer"),
      teams: viewerContext.teams.filter((team) => team.id !== viewer.context.teams[0].id) };
    const result = await teams.listEnterpriseTeamStateAsync(context);
    expect(result.notifications.map((notice) => notice.id)).not.toContain(seeded.ownNotification.id);
    expect(result.auditLog).toEqual([]);
    vi.doMock("next/headers", () => ({ cookies: () => ({
      get: (name: string) => name === "sena_session" ? { value: viewer.token } : undefined
    }) }));
    const route = await import("../../../app/api/sena/team/route");
    const response = await route.GET(new Request("http://localhost/api/sena/team"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.notifications.map((notice: { id: string }) => notice.id)).not.toContain(seeded.ownNotification.id);
    expect(body.auditLog.map((entry: { id: string }) => entry.id)).not.toContain(seeded.ownAudit);
    expect(body.auditLog.map((entry: { id: string }) => entry.id)).not.toContain(seeded.foreignAudit);
  });

  it("keeps pending invitation redemption codes visible only to members allowed to invite", async () => {
    const { owner, viewer, viewerContext, teams } = await setup();
    const invitations = await import("../enterprise/auth-invitations");
    const invitation = await invitations.createEnterpriseInvitationAsync(owner.context, {
      teamId: owner.context.teams[0].id, email: "new-pi@synthetic.test", role: "pi"
    });
    const managerResult = await teams.listEnterpriseTeamStateAsync(owner.context);
    expect(managerResult.invitations.find((row) => row.id === invitation.id)?.inviteCode).toBe(invitation.inviteCode);
    const viewerResult = await teams.listEnterpriseTeamStateAsync(viewerContext);
    expect(viewerResult.invitations.map((row) => row.id)).not.toContain(invitation.id);
    vi.doMock("next/headers", () => ({ cookies: () => ({
      get: (name: string) => name === "sena_session" ? { value: viewer.token } : undefined
    }) }));
    const route = await import("../../../app/api/sena/team/route");
    const response = await route.GET(new Request("http://localhost/api/sena/team"));
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain(invitation.inviteCode);
  });
});
