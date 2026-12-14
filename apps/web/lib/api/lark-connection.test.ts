import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";

import { consumeLarkCode, db, larkMemberOf, tables } from "@waka/db";
import { dropTestOrgs, dropTestUsers, makeTestMember, makeTestOrg, makeTestUser } from "@waka/db/testing";

import { DELETE as deleteConn, GET as getConn, POST as saveConn } from "../../app/api/orgs/[orgId]/channels/lark/route";
import { DELETE as deleteBind, GET as getBind, POST as startBind } from "../../app/api/orgs/[orgId]/channels/lark/binding/route";
import { setSessionResolverForTests } from "../auth/session-user";
import { invalidateLarkConnections } from "../lark-connection";

const orgs = new Set<string>();
const users = new Set<string>();
const BASE = "https://app.example.test";

let mockServer: Server;
let savedBaseUrl: string | undefined;
let savedOrigin: string | undefined;
let savedSecretKey: string | undefined;

before(async () => {
  mockServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const bodyText = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "/";

    if (url === "/open-apis/auth/v3/tenant_access_token/internal") {
      const parsed = JSON.parse(bodyText) as { app_secret?: string };
      if (parsed.app_secret !== "valid-secret") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: 10003, msg: "invalid secret" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 0, tenant_access_token: "tok_test", expire: 7200 }));
      return;
    }
    if (url === "/open-apis/bot/v3/info") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: 0, bot: { open_id: "ou_bot_api", app_name: "Waka Lark Bot" } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === "object");

  savedBaseUrl = process.env.WAKA_LARK_API_BASE_URL;
  savedOrigin = process.env.BETTER_AUTH_URL;
  savedSecretKey = process.env.CHANNEL_SECRET_KEY;
  process.env.WAKA_LARK_API_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.BETTER_AUTH_URL = BASE;
  process.env.CHANNEL_SECRET_KEY = "test-channel-secret-key-32-bytes";
});

after(async () => {
  setSessionResolverForTests(undefined);
  if (savedBaseUrl === undefined) delete process.env.WAKA_LARK_API_BASE_URL;
  else process.env.WAKA_LARK_API_BASE_URL = savedBaseUrl;
  if (savedOrigin === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedOrigin;
  if (savedSecretKey === undefined) delete process.env.CHANNEL_SECRET_KEY;
  else process.env.CHANNEL_SECRET_KEY = savedSecretKey;
  invalidateLarkConnections();
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  await dropTestOrgs(orgs);
  await dropTestUsers(users);
  await db.$client.end();
});

async function setupOrgAndActors() {
  const orgId = await makeTestOrg(`lark_api_${randomUUID()}`);
  orgs.add(orgId);
  const adminId = await makeTestUser();
  const memberIdUser = await makeTestUser();
  users.add(adminId);
  users.add(memberIdUser);
  await db.update(tables.user).set({ emailVerified: true }).where(eq(tables.user.id, adminId));
  await db.update(tables.user).set({ emailVerified: true }).where(eq(tables.user.id, memberIdUser));
  await makeTestMember(orgId, adminId);
  await db.update(tables.member).set({ role: "admin" }).where(eq(tables.member.id, `m-${orgId}-${adminId}`));
  await makeTestMember(orgId, memberIdUser);
  return { orgId, adminId, memberUserId: memberIdUser };
}

describe("Lark console API routes", () => {
  it("enforces admin setup, seals secrets, hides webhookUrl from members, supports binding/unlinking, and cascades on disconnect", async () => {
    const { orgId, adminId, memberUserId } = await setupOrgAndActors();
    const { orgId: otherOrgId, adminId: otherAdminId } = await setupOrgAndActors();
    const appId = `cli_${randomUUID().replaceAll("-", "").slice(0, 16)}`;

    // Member cannot configure Lark.
    setSessionResolverForTests(async () => memberUserId);
    const forbiddenSave = await saveConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId,
          appSecret: "valid-secret",
          encryptKey: "enc-key-123",
          verificationToken: "ver-tok-123",
        }),
      }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(forbiddenSave.status, 403);

    // Invalid secret is rejected before persisting.
    setSessionResolverForTests(async () => adminId);
    const badCreds = await saveConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId,
          appSecret: "wrong-secret",
          encryptKey: "enc-key-123",
          verificationToken: "ver-tok-123",
        }),
      }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(badCreds.status, 400);
    assert.equal((await badCreds.json()).error, "lark_credentials_invalid");

    // Admin saves valid Lark credentials and receives webhookUrl without any plaintext secrets.
    const saved = await saveConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId,
          appSecret: "valid-secret",
          encryptKey: "enc-key-123",
          verificationToken: "ver-tok-123",
        }),
      }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(saved.status, 200);
    const savedJson = await saved.json() as Record<string, unknown>;
    assert.equal(savedJson.connected, true);
    assert.equal(savedJson.botName, "Waka Lark Bot");
    assert.match(String(savedJson.webhookUrl), new RegExp(`^${BASE}/eve/v1/lark/`));
    assert.equal(JSON.stringify(savedJson).includes("valid-secret"), false);
    assert.equal(JSON.stringify(savedJson).includes("enc-key-123"), false);
    assert.equal(JSON.stringify(savedJson).includes("ver-tok-123"), false);

    // Another org cannot bind the same (domain, appId).
    setSessionResolverForTests(async () => otherAdminId);
    const conflict = await saveConn(
      new Request(`${BASE}/api/orgs/${otherOrgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId,
          appSecret: "valid-secret",
          encryptKey: "enc-key-456",
          verificationToken: "ver-tok-456",
        }),
      }),
      { params: Promise.resolve({ orgId: otherOrgId }) },
    );
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error, "lark_app_in_use");

    // Member reads status: sees connected botName, does NOT see webhookUrl.
    setSessionResolverForTests(async () => memberUserId);
    const memberStatus = await getConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(memberStatus.status, 200);
    const memberStatusJson = await memberStatus.json() as { connected: boolean; webhookUrl: string | null; canManage: boolean };
    assert.equal(memberStatusJson.connected, true);
    assert.equal(memberStatusJson.canManage, false);
    assert.equal(memberStatusJson.webhookUrl, null);

    // Member generates binding code, redeems it, sees linked=true, then unlinks.
    const started = await startBind(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark/binding`, { method: "POST", headers: { Origin: BASE } }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(started.status, 200);
    const { code } = await started.json() as { code: string };
    assert.match(code, /^WAKA-/);

    const connRow = await db.query.larkConnection.findFirst({ where: { organizationId: orgId }, columns: { id: true } });
    assert.ok(connRow);
    const redeemed = await consumeLarkCode(connRow.id, "ou_member_1", code);
    assert.equal(redeemed.status, "linked");

    const bindStatus = await getBind(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark/binding`),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal((await bindStatus.json()).linked, true);

    const unlinked = await deleteBind(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark/binding`, { method: "DELETE", headers: { Origin: BASE } }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(unlinked.status, 200);
    assert.equal(await larkMemberOf(connRow.id, "ou_member_1"), null);

    // Re-link member, then verify attempting to switch orgId to an appId already owned by otherOrgId
    // returns 409 and rolls back cleanly without deleting the existing connection or member bindings.
    const started2 = await startBind(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark/binding`, { method: "POST", headers: { Origin: BASE } }),
      { params: Promise.resolve({ orgId }) },
    );
    const { code: code2 } = await started2.json() as { code: string };
    assert.equal((await consumeLarkCode(connRow.id, "ou_member_2", code2)).status, "linked");

    const otherAppId = `cli_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
    setSessionResolverForTests(async () => otherAdminId);
    const otherSaved = await saveConn(
      new Request(`${BASE}/api/orgs/${otherOrgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId: otherAppId,
          appSecret: "valid-secret",
          encryptKey: "enc-key-other",
          verificationToken: "ver-tok-other",
        }),
      }),
      { params: Promise.resolve({ orgId: otherOrgId }) },
    );
    assert.equal(otherSaved.status, 200);

    setSessionResolverForTests(async () => adminId);
    const switchConflict = await saveConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: BASE },
        body: JSON.stringify({
          domain: "lark",
          appId: otherAppId,
          appSecret: "valid-secret",
          encryptKey: "enc-key-123",
          verificationToken: "ver-tok-123",
        }),
      }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(switchConflict.status, 409);
    assert.equal((await switchConflict.json()).error, "lark_app_in_use");
    // Original connection and member binding must still be intact.
    assert.equal((await larkMemberOf(connRow.id, "ou_member_2"))?.orgId, orgId);

    const deleted = await deleteConn(
      new Request(`${BASE}/api/orgs/${orgId}/channels/lark`, { method: "DELETE", headers: { Origin: BASE } }),
      { params: Promise.resolve({ orgId }) },
    );
    assert.equal(deleted.status, 200);
    assert.equal((await deleted.json()).connected, false);
    assert.equal(await larkMemberOf(connRow.id, "ou_member_2"), null);
  });
});
