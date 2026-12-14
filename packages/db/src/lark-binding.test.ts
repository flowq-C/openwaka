import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";

import { dropTestOrgs, dropTestUsers, makeTestMember, makeTestOrg, makeTestUser } from "@waka/db/testing";
import { db, requireRow } from "./client";
import { sealChannelSecret } from "./channel-secret";
import { ensureChat } from "./chat";
import { createReminder } from "./reminder";
import {
  consumeLarkCode,
  larkBindCodeIn,
  larkMemberOf,
  larkThreadId,
  newLarkBindCode,
  parseLarkThreadId,
  resolveLarkMove,
  startLarkBinding,
} from "./lark-binding";
import { pollDueReminders } from "./reminder-run";
import * as tables from "./schema";

const orgs = new Set<string>();
const users = new Set<string>();

after(async () => {
  await dropTestOrgs(orgs);
  await dropTestUsers(users);
  await db.$client.end();
});

const TEST_SECRET_ENV = { CHANNEL_SECRET_KEY: "test-channel-secret-key-32-bytes" };

async function makeOrgWithLark() {
  const orgId = await makeTestOrg(`lark_${randomUUID()}`);
  orgs.add(orgId);
  const [conn] = await db
    .insert(tables.larkConnection)
    .values({
      organizationId: orgId,
      domain: "lark",
      appId: `cli_${randomUUID().replaceAll("-", "").slice(0, 16)}`,
      appSecretSealed: sealChannelSecret("test-secret", TEST_SECRET_ENV),
      encryptKeySealed: sealChannelSecret("test-encrypt-key", TEST_SECRET_ENV),
      verificationTokenSealed: sealChannelSecret("test-verify-token", TEST_SECRET_ENV),
      botOpenId: `ou_bot_${randomUUID().slice(0, 8)}`,
      botName: "Waka Test Bot",
    })
    .returning();
  return { orgId, connection: requireRow(conn) };
}

async function addVerifiedMember(orgId: string) {
  const userId = await makeTestUser();
  await db.update(tables.user).set({ emailVerified: true }).where(eq(tables.user.id, userId));
  users.add(userId);
  await makeTestMember(orgId, userId);
  return { memberId: `m-${orgId}-${userId}`, userId };
}

test("Lark code format and thread ID helpers round-trip cleanly", () => {
  const code = newLarkBindCode();
  assert.match(code, /^WAKA(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
  assert.equal(larkBindCodeIn(`please link ${code.toLowerCase()} now`), code);
  assert.equal(larkBindCodeIn("hello world"), null);
  assert.equal(larkBindCodeIn("x".repeat(200) + code), null);

  const dm = larkThreadId("conn_1", "oc_chat1");
  assert.equal(dm, "lark:conn_1:oc_chat1");
  assert.deepEqual(parseLarkThreadId(dm), { connectionId: "conn_1", chatId: "oc_chat1", rootId: "" });

  const thread = larkThreadId("conn_1", "oc_chat1", "om_root1");
  assert.equal(thread, "lark:conn_1:oc_chat1:om_root1");
  assert.deepEqual(parseLarkThreadId(thread), { connectionId: "conn_1", chatId: "oc_chat1", rootId: "om_root1" });
  assert.equal(parseLarkThreadId("slack:C123"), null);
});

test("Lark binding consumes only the current unexpired code on the matching connection, once under concurrency", async () => {
  const { orgId, connection } = await makeOrgWithLark();
  const { connection: otherConn } = await makeOrgWithLark();
  const { memberId } = await addVerifiedMember(orgId);

  const expired = await startLarkBinding(memberId, connection.id, new Date(0));
  assert.equal((await consumeLarkCode(connection.id, "ou_u1", expired.code)).status, "invalid");

  const replaced = await startLarkBinding(memberId, connection.id);
  const pending = await startLarkBinding(memberId, connection.id);
  assert.equal((await consumeLarkCode(connection.id, "ou_u1", replaced.code)).status, "invalid");
  // Code generated for org A cannot be redeemed on org B's Lark app.
  assert.equal((await consumeLarkCode(otherConn.id, "ou_u1", pending.code)).status, "invalid");

  const outcomes = await Promise.all([
    consumeLarkCode(connection.id, "ou_u1", pending.code),
    consumeLarkCode(connection.id, "ou_u2", pending.code),
  ]);
  assert.equal(outcomes.filter((o) => o.status === "linked").length, 1);
  assert.equal((await consumeLarkCode(connection.id, "ou_u3", pending.code)).status, "invalid");

  const winner = outcomes[0].status === "linked" ? "ou_u1" : "ou_u2";
  const linked = await larkMemberOf(connection.id, winner);
  assert.equal(linked?.memberId, memberId);
  assert.equal(linked?.orgId, orgId);
});

test("Lark binding evaluates UTC expiry correctly under non-UTC PostgreSQL session time zones", async () => {
  const { orgId, connection } = await makeOrgWithLark();
  const { memberId } = await addVerifiedMember(orgId);
  const { memberId: expiredMemberId } = await addVerifiedMember(orgId);
  const pending = await startLarkBinding(memberId, connection.id);
  const recentlyExpired = await startLarkBinding(expiredMemberId, connection.id, new Date(Date.now() - 11 * 60_000));

  const setPoolTimeZone = async (sqlText: string) => {
    const count = Math.max(db.$client.totalCount, 1);
    const clients = [];
    try {
      for (let i = 0; i < count; i++) {
        const client = await db.$client.connect();
        await client.query(sqlText);
        clients.push(client);
      }
    } finally {
      for (const client of clients) client.release();
    }
  };

  try {
    await setPoolTimeZone("SET TIME ZONE 'Asia/Shanghai'");
    const outcome = await consumeLarkCode(connection.id, "ou_shanghai", pending.code);
    assert.equal(outcome.status, "linked");
    const linked = await larkMemberOf(connection.id, "ou_shanghai");
    assert.equal(linked?.memberId, memberId);

    // Under UTC-8, a code expired 1 minute ago must still be rejected rather than shifted +8h into the future.
    await setPoolTimeZone("SET TIME ZONE 'America/Los_Angeles'");
    const expiredOutcome = await consumeLarkCode(connection.id, "ou_la", recentlyExpired.code);
    assert.equal(expiredOutcome.status, "invalid");
  } finally {
    await setPoolTimeZone("RESET TIME ZONE");
  }
});

test("moving a Lark open_id between members requires explicit confirmation and cascades on delete", async () => {
  const { orgId, connection } = await makeOrgWithLark();
  const first = await addVerifiedMember(orgId);
  const second = await addVerifiedMember(orgId);

  assert.equal((await consumeLarkCode(connection.id, "ou_shared", (await startLarkBinding(first.memberId, connection.id)).code)).status, "linked");
  const codeForSecond = (await startLarkBinding(second.memberId, connection.id)).code;
  assert.equal((await consumeLarkCode(connection.id, "ou_shared", codeForSecond)).status, "confirmation_required");
  assert.equal((await larkMemberOf(connection.id, "ou_shared"))?.memberId, first.memberId);

  assert.equal((await resolveLarkMove(connection.id, "ou_shared", "cancel")).status, "cancelled");
  assert.equal((await resolveLarkMove(connection.id, "ou_shared", "confirm")).status, "no_pending_move");

  assert.equal((await consumeLarkCode(connection.id, "ou_shared", codeForSecond)).status, "confirmation_required");
  assert.equal((await resolveLarkMove(connection.id, "ou_shared", "confirm")).status, "linked");
  assert.equal((await larkMemberOf(connection.id, "ou_shared"))?.memberId, second.memberId);

  // Deleting the team's lark_connection cascades all member bindings.
  await db.delete(tables.larkConnection).where(eq(tables.larkConnection.id, connection.id));
  assert.equal(await larkMemberOf(connection.id, "ou_shared"), null);
});

test("scheduled reminder target resolution supports Lark chats and fails cleanly after unlink or disconnect", async () => {
  const { orgId, connection } = await makeOrgWithLark();
  const { memberId, userId } = await addVerifiedMember(orgId);
  const openId = `ou_sched_${randomUUID().slice(0, 8)}`;
  assert.equal((await consumeLarkCode(connection.id, openId, (await startLarkBinding(memberId, connection.id)).code)).status, "linked");

  const chat = await ensureChat({
    organizationId: orgId,
    platform: "lark",
    channelId: larkThreadId(connection.id, "oc_dm_1"),
    threadRootId: memberId,
    chatType: "p2p",
  });
  const createdAt = new Date("2026-12-14T09:00:00.000Z");
  const pollAt = new Date("2026-12-14T10:01:00.000Z");
  const rem = await createReminder({
    organizationId: orgId,
    createdByUserId: userId,
    chatId: chat.id,
    title: "Daily Lark check",
    instruction: "Check metrics",
    schedule: { kind: "once", at: "2026-12-14T10:00" },
    timeZone: "UTC",
    visibility: "personal",
    now: createdAt,
  });

  const jobs: Array<{ target: { platform: string; larkConnectionId?: string; larkOpenId?: string } }> = [];
  await pollDueReminders({
    now: pollAt,
    reminderIds: [rem.id],
    dispatch: (job) => jobs.push(job as never),
  });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.target.platform, "lark");
  assert.equal(jobs[0]?.target.larkConnectionId, connection.id);
  assert.equal(jobs[0]?.target.larkOpenId, openId);

  // Unlink member and create a second reminder: should fail with lark_not_linked.
  await db.delete(tables.larkBinding).where(eq(tables.larkBinding.memberId, memberId));
  const rem2 = await createReminder({
    organizationId: orgId,
    createdByUserId: userId,
    chatId: chat.id,
    title: "After unlink",
    instruction: "Check metrics",
    schedule: { kind: "once", at: "2026-12-14T10:00" },
    timeZone: "UTC",
    visibility: "personal",
    now: createdAt,
  });
  const { outcomes: outcomes2 } = await pollDueReminders({
    now: pollAt,
    reminderIds: [rem2.id],
    dispatch: () => { throw new Error("should not dispatch"); },
  });
  assert.equal(outcomes2[0]?.outcome, "failed");
  assert.equal(outcomes2[0]?.reason, "lark_not_linked");

  // Disconnect app and verify failure reason is lark_not_configured.
  await db.delete(tables.larkConnection).where(eq(tables.larkConnection.id, connection.id));
  const rem3 = await createReminder({
    organizationId: orgId,
    createdByUserId: userId,
    chatId: chat.id,
    title: "After disconnect",
    instruction: "Check metrics",
    schedule: { kind: "once", at: "2026-12-14T10:00" },
    timeZone: "UTC",
    visibility: "personal",
    now: createdAt,
  });
  const { outcomes: outcomes3 } = await pollDueReminders({
    now: pollAt,
    reminderIds: [rem3.id],
    dispatch: () => { throw new Error("should not dispatch"); },
  });
  assert.equal(outcomes3[0]?.outcome, "failed");
  assert.equal(outcomes3[0]?.reason, "lark_not_configured");
});
