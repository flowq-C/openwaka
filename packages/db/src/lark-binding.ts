import { createHash, randomInt } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";

import { db, transaction, type Database } from "./client";
import type { MoveAction } from "./channel-rebind";
import { canLinkChat } from "./placeholder-email";
import * as tables from "./schema";

const LARK_DOMAINS = ["lark", "feishu"] as const;
export type LarkDomain = (typeof LARK_DOMAINS)[number];

export function isLarkDomain(value: unknown): value is LarkDomain {
  return value === "lark" || value === "feishu";
}

/** How long a one-time Lark member binding code stays valid. */
const LARK_BIND_CODE_TTL_MS = 10 * 60 * 1000;

/** Crockford base32 without I, L, O and U so codes are unambiguous to copy or retype. */
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const BIND_CODE_PATTERN = /\bWAKA(?:-[0-9A-HJKMNP-TV-Z]{4}){4}\b(?!-)/i;
const CODE_MESSAGE_MAX_CHARS = 120;

/** Generate an 80-bit one-time Lark binding code (`WAKA-XXXX-XXXX-XXXX-XXXX`). */
export function newLarkBindCode(): string {
  const group = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  return ["WAKA", ...Array.from({ length: 4 }, group)].join("-");
}

/** Extract a normalized one-time binding code from a short DM message, or null. */
export function larkBindCodeIn(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > CODE_MESSAGE_MAX_CHARS) return null;
  return BIND_CODE_PATTERN.exec(trimmed)?.[0].toUpperCase() ?? null;
}

/** SHA-256 hex digest of a normalized binding code. Only the hash is stored in the database. */
function hashLarkBindCode(code: string): string {
  return createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
}

/** Canonical thread identifier stored in `chat.channelId` for Lark conversations. */
export function larkThreadId(connectionId: string, chatId: string, rootId = ""): string {
  return rootId ? `lark:${connectionId}:${chatId}:${rootId}` : `lark:${connectionId}:${chatId}`;
}

/** Parse a Lark `chat.channelId` back into its connection, chat, and optional thread root IDs. */
export function parseLarkThreadId(threadId: string): { connectionId: string; chatId: string; rootId: string } | null {
  const parts = threadId.split(":");
  if ((parts.length !== 3 && parts.length !== 4) || parts[0] !== "lark") return null;
  const [, connectionId, chatId, rootId = ""] = parts;
  if (!connectionId || !chatId) return null;
  return { connectionId, chatId, rootId };
}

export type LarkMember = {
  memberId: string;
  orgId: string;
  userId: string;
  boundAt: Date;
  larkConnectionId: string;
  larkOpenId: string;
};

/** Resolve the live workspace member currently linked to `(larkConnectionId, larkOpenId)`. */
export async function larkMemberOf(larkConnectionId: string, larkOpenId: string): Promise<LarkMember | null> {
  const link = await db.query.larkBinding
    .findFirst({
      where: { larkConnectionId, larkOpenId },
      columns: { boundAt: true, larkConnectionId: true, larkOpenId: true },
      with: {
        member: { columns: { id: true, organizationId: true, userId: true } },
        connection: { columns: { organizationId: true } },
      },
    })
    .then((row) => row ?? null);
  if (!link?.boundAt || !link.larkOpenId || link.member.organizationId !== link.connection.organizationId) return null;
  return {
    memberId: link.member.id,
    orgId: link.member.organizationId,
    userId: link.member.userId,
    boundAt: link.boundAt,
    larkConnectionId: link.larkConnectionId,
    larkOpenId: link.larkOpenId,
  };
}

/**
 * Issue a fresh one-time binding code for `memberId` on the organization's active `larkConnectionId`.
 * Replaces any existing pending code while keeping an existing link on the same connection.
 */
export async function startLarkBinding(memberId: string, larkConnectionId: string, now = new Date()) {
  const [memberRow, connectionRow] = await Promise.all([
    db.query.member.findFirst({ where: { id: memberId }, columns: { id: true, organizationId: true } }),
    db.query.larkConnection.findFirst({ where: { id: larkConnectionId }, columns: { id: true, organizationId: true } }),
  ]);
  if (!memberRow || !connectionRow || memberRow.organizationId !== connectionRow.organizationId) {
    throw new Error("lark_connection_mismatch");
  }
  const code = newLarkBindCode();
  const expiresAt = new Date(now.getTime() + LARK_BIND_CODE_TTL_MS);
  const codeHash = hashLarkBindCode(code);
  await transaction(async (tx) => {
    const existing = await tx.query.larkBinding
      .findFirst({ where: { memberId }, columns: { larkConnectionId: true } })
      .then((row) => row ?? null);
    if (existing && existing.larkConnectionId !== larkConnectionId) {
      await tx.delete(tables.larkBinding).where(eq(tables.larkBinding.memberId, memberId));
    }
    await tx
      .insert(tables.larkBinding)
      .values({ memberId, larkConnectionId, codeHash, codeExpiresAt: expiresAt })
      .onConflictDoUpdate({
        target: tables.larkBinding.memberId,
        set: { larkConnectionId, codeHash, codeExpiresAt: expiresAt },
      });
  });
  return { code, expiresAt };
}

type BindingRow = {
  memberId: string;
  userId: string;
  organizationId: string;
  organizationName: string;
  email: string;
  emailVerified: boolean;
  larkOpenId: string | null;
  codeHash: string | null;
  valid: boolean;
};

type PendingLarkMove = {
  previousMemberId: string;
  targetMemberId: string;
  codeHash: string;
};

type LarkBindOutcome =
  | { status: "linked"; organizationName: string; memberId: string; codeHash: string }
  | { status: "confirmation_required"; currentTeam: string; targetTeam: string; targetEmail: string }
  | { status: "move_pending" | "no_pending_move" | "cancelled" | "invalid" | "email_verification_required" };

async function resolveLarkBinding(
  tx: Database,
  larkConnectionId: string,
  larkOpenId: string,
  request: { codeHash: string } | { action: MoveAction },
): Promise<
  | { status: "ready"; target: BindingRow; previous?: BindingRow; codeHash: string }
  | Exclude<LarkBindOutcome, { status: "linked" }>
> {
  const namespace = `rebind:lark:${larkConnectionId}`;
  const id = `${namespace}:${larkOpenId}`;
  let codeHash: string;
  let pending: PendingLarkMove | undefined;

  if ("action" in request) {
    const [entry] = await tx.delete(tables.verification).where(eq(tables.verification.id, id)).returning();
    if (!entry) return { status: "no_pending_move" };
    if (entry.expiresAt.getTime() <= Date.now()) return { status: "invalid" };
    if (request.action === "cancel") return { status: "cancelled" };
    pending = JSON.parse(entry.value) as PendingLarkMove;
    codeHash = pending.codeHash;
  } else {
    codeHash = request.codeHash;
    await tx.execute(
      sql`DELETE FROM verification WHERE identifier = ${namespace} AND "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')`,
    );
  }

  const rows = await tx.execute<BindingRow>(sql`
    SELECT b."memberId", m."userId", m."organizationId", o.name AS "organizationName", u.email, u."emailVerified",
      b."larkOpenId", b."codeHash", b."codeExpiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') AS valid
    FROM lark_binding b
    JOIN lark_connection c ON c.id = b."larkConnectionId"
    JOIN member m ON m.id = b."memberId" AND m."organizationId" = c."organizationId"
    JOIN "user" u ON u.id = m."userId"
    JOIN organization o ON o.id = m."organizationId"
    WHERE b."larkConnectionId" = ${larkConnectionId}
      AND (b."codeHash" = ${codeHash} OR b."larkOpenId" = ${larkOpenId})
    ORDER BY b."memberId" FOR UPDATE OF b
  `, "objects");

  const target = rows.find((row) => row.codeHash === codeHash && row.valid);
  if (!target) return { status: "invalid" };
  if (!canLinkChat(target)) return { status: "email_verification_required" };
  const previous = rows.find((row) => row.larkOpenId === larkOpenId && row.memberId !== target.memberId);
  if (pending && (previous?.memberId !== pending.previousMemberId || target.memberId !== pending.targetMemberId)) {
    return { status: "invalid" };
  }
  if (previous && !pending) {
    const move: PendingLarkMove = { codeHash, previousMemberId: previous.memberId, targetMemberId: target.memberId };
    const saved = await tx
      .insert(tables.verification)
      .values({
        id,
        identifier: namespace,
        value: JSON.stringify(move),
        expiresAt: new Date(Date.now() + 5 * 60_000),
      })
      .onConflictDoNothing()
      .returning({ id: tables.verification.id });
    if (!saved.length) return { status: "move_pending" };
    return {
      status: "confirmation_required",
      currentTeam: previous.organizationName,
      targetTeam: target.organizationName,
      targetEmail: target.email,
    };
  }
  if (!pending) await tx.delete(tables.verification).where(eq(tables.verification.id, id));
  return { status: "ready", target, previous, codeHash };
}

function bindLark(
  larkConnectionId: string,
  larkOpenId: string,
  request: { codeHash: string } | { action: MoveAction },
): Promise<LarkBindOutcome> {
  return transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`waka:lark-binding:${larkConnectionId}:${larkOpenId}`}, 0))`,
    );
    const decision = await resolveLarkBinding(tx, larkConnectionId, larkOpenId, request);
    if (decision.status !== "ready") return decision;
    const { previous, target, codeHash } = decision;
    if (previous?.codeHash) {
      await tx
        .update(tables.larkBinding)
        .set({ larkOpenId: null, boundAt: null })
        .where(and(eq(tables.larkBinding.memberId, previous.memberId), eq(tables.larkBinding.larkConnectionId, larkConnectionId)));
    } else if (previous) {
      await tx
        .delete(tables.larkBinding)
        .where(and(eq(tables.larkBinding.memberId, previous.memberId), eq(tables.larkBinding.larkConnectionId, larkConnectionId)));
    }
    await tx
      .update(tables.larkBinding)
      .set({ larkOpenId, boundAt: new Date(), codeHash: null, codeExpiresAt: null })
      .where(and(eq(tables.larkBinding.memberId, target.memberId), eq(tables.larkBinding.larkConnectionId, larkConnectionId)));
    return { status: "linked" as const, organizationName: target.organizationName, memberId: target.memberId, codeHash };
  });
}

export function consumeLarkCode(larkConnectionId: string, larkOpenId: string, code: string) {
  return bindLark(larkConnectionId, larkOpenId, { codeHash: hashLarkBindCode(code) });
}

export function resolveLarkMove(larkConnectionId: string, larkOpenId: string, action: MoveAction) {
  return bindLark(larkConnectionId, larkOpenId, { action });
}
