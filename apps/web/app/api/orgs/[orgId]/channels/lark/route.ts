import {
  db,
  hasDatabaseError,
  isLarkDomain,
  sealChannelSecret,
  tables,
  transaction,
  type LarkDomain,
} from "@waka/db";
import { and, eq, sql } from "drizzle-orm";

import { json, requireOrgAdmin, requireOrgMember } from "@/lib/api/org-context";
import { isOrgAdminRole } from "@/lib/api/org-role";
import { getLarkBotInfo, LarkApiError } from "@/lib/lark-api";
import { invalidateLarkConnections, larkWebhookUrl } from "@/lib/lark-connection";

type Params = { params: Promise<{ orgId: string }> };

const returningFields = {
  id: tables.larkConnection.id,
  domain: tables.larkConnection.domain,
  appId: tables.larkConnection.appId,
  botName: tables.larkConnection.botName,
  updatedAt: tables.larkConnection.updatedAt,
};

const statusFields = {
  id: true,
  domain: true,
  appId: true,
  botName: true,
  updatedAt: true,
} as const;

type ConnectionSummary = {
  id: string;
  domain: string;
  appId: string;
  botName: string;
  updatedAt: Date;
};

function connectionPayload(
  connection: ConnectionSummary | null,
  canManage: boolean,
  binding: { boundAt: Date | null } | null,
) {
  return json({
    connected: Boolean(connection),
    domain: connection?.domain ?? null,
    appId: connection?.appId ?? null,
    botName: connection?.botName ?? null,
    connectedAt: connection?.updatedAt.toISOString() ?? null,
    canManage,
    webhookUrl: connection && canManage ? larkWebhookUrl(connection.id) : null,
    binding: {
      linked: Boolean(connection && binding?.boundAt),
      boundAt: connection && binding?.boundAt ? binding.boundAt.toISOString() : null,
    },
  });
}

async function readMemberBinding(organizationId: string, userId: string) {
  const member = await db.query.member
    .findFirst({
      where: { organizationId, userId },
      columns: { id: true },
      with: { larkBinding: { columns: { boundAt: true } } },
    })
    .then((row) => row ?? null);
  return member?.larkBinding ?? null;
}

export async function GET(request: Request, { params }: Params) {
  const { orgId } = await params;
  const ctx = await requireOrgMember(request, orgId);
  if (!ctx.ok) return json({ error: ctx.error }, ctx.status);
  const [connection, binding] = await Promise.all([
    db.query.larkConnection
      .findFirst({ where: { organizationId: ctx.actor.organizationId }, columns: statusFields })
      .then((row) => row ?? null),
    readMemberBinding(ctx.actor.organizationId, ctx.actor.userId),
  ]);
  return connectionPayload(connection, isOrgAdminRole(ctx.actor.role), binding);
}

function readTrimmedString(value: unknown, maxLen = 512): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

export async function POST(request: Request, { params }: Params) {
  const { orgId } = await params;
  const ctx = await requireOrgAdmin(request, orgId);
  if (!ctx.ok) return json({ error: ctx.error }, ctx.status);

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "invalid_input" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const domain: LarkDomain | null = isLarkDomain(body.domain) ? body.domain : null;
  const appId = readTrimmedString(body.appId, 128);
  const appSecret = readTrimmedString(body.appSecret, 512);
  const encryptKey = readTrimmedString(body.encryptKey, 512);
  const verificationToken = readTrimmedString(body.verificationToken, 512);
  if (!domain || !appId || !appSecret || !encryptKey || !verificationToken) {
    return json({ error: "invalid_input" }, 400);
  }

  let botInfo: { openId: string; appName: string };
  try {
    botInfo = await getLarkBotInfo({ domain, appId, appSecret });
  } catch (error) {
    if (error instanceof LarkApiError && error.message.includes("bot capability")) {
      return json({ error: "lark_bot_disabled" }, 400);
    }
    return json({ error: "lark_credentials_invalid" }, 400);
  }

  let sealed: { appSecretSealed: string; encryptKeySealed: string; verificationTokenSealed: string };
  try {
    sealed = {
      appSecretSealed: sealChannelSecret(appSecret),
      encryptKeySealed: sealChannelSecret(encryptKey),
      verificationTokenSealed: sealChannelSecret(verificationToken),
    };
  } catch {
    return json({ error: "secret_unavailable" }, 503);
  }

  const organizationId = ctx.actor.organizationId;
  let saved: ConnectionSummary | undefined;
  let replaced: { id: string; appId: string } | null = null;
  try {
    await transaction(async (tx) => {
      const existing = await tx.query.larkConnection
        .findFirst({ where: { organizationId }, columns: { id: true, domain: true, appId: true } })
        .then((row) => row ?? null);

      if (existing && existing.domain === domain && existing.appId === appId) {
        // Updating credentials on the same app keeps the Webhook URL and existing member bindings intact.
        const [updated] = await tx
          .update(tables.larkConnection)
          .set({
            ...sealed,
            botOpenId: botInfo.openId,
            botName: botInfo.appName,
            createdById: ctx.actor.userId,
          })
          .where(eq(tables.larkConnection.id, existing.id))
          .returning(returningFields);
        saved = updated;
        return;
      }

      if (existing) {
        // Switching to a different app atomically replaces the old connection inside the same transaction
        // so a unique-constraint conflict (23505) rolls back cleanly without deleting existing bindings.
        await tx.delete(tables.larkConnection).where(eq(tables.larkConnection.id, existing.id));
        replaced = { id: existing.id, appId: existing.appId };
      }
      const [inserted] = await tx
        .insert(tables.larkConnection)
        .values({
          organizationId,
          domain,
          appId,
          ...sealed,
          botOpenId: botInfo.openId,
          botName: botInfo.appName,
          createdById: ctx.actor.userId,
        })
        .returning(returningFields);
      saved = inserted;
    });
  } catch (error) {
    if (hasDatabaseError(error, "23505")) {
      return json({ error: "lark_app_in_use" }, 409);
    }
    throw error;
  }

  invalidateLarkConnections(appId);
  if (replaced) {
    const oldConn: { id: string; appId: string } = replaced;
    if (oldConn.appId !== appId) invalidateLarkConnections(oldConn.appId);
    const prefix = `${oldConn.id}:`;
    const rebindNamespace = `rebind:lark:${oldConn.id}`;
    await db.execute(sql`
      DELETE FROM chat_state_cache
      WHERE key_prefix IN ('lark-event', 'lark-card', 'lark-batch-selection')
        AND left(cache_key, ${prefix.length}) = ${prefix}
    `).catch(() => {});
    await db.execute(sql`DELETE FROM "verification" WHERE identifier = ${rebindNamespace}`).catch(() => {});
  }

  const binding = await readMemberBinding(organizationId, ctx.actor.userId);
  return connectionPayload(saved ?? null, true, binding);
}

export async function DELETE(request: Request, { params }: Params) {
  const { orgId } = await params;
  const ctx = await requireOrgAdmin(request, orgId);
  if (!ctx.ok) return json({ error: ctx.error }, ctx.status);

  const [removed] = await db
    .delete(tables.larkConnection)
    .where(and(eq(tables.larkConnection.organizationId, ctx.actor.organizationId)))
    .returning({ id: tables.larkConnection.id, appId: tables.larkConnection.appId });

  if (removed) {
    invalidateLarkConnections(removed.appId);
    const prefix = `${removed.id}:`;
    const rebindNamespace = `rebind:lark:${removed.id}`;
    await db.execute(sql`
      DELETE FROM chat_state_cache
      WHERE key_prefix IN ('lark-event', 'lark-card', 'lark-batch-selection')
        AND left(cache_key, ${prefix.length}) = ${prefix}
    `).catch(() => {});
    await db.execute(sql`DELETE FROM "verification" WHERE identifier = ${rebindNamespace}`).catch(() => {});
  }

  return connectionPayload(null, true, null);
}
