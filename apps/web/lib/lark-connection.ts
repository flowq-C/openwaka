import { db, isLarkDomain, openChannelSecret, type LarkDomain } from "@waka/db";

import { appBaseURL } from "./auth/origin";
import { invalidateLarkTokenCache } from "./lark-api";

export const LARK_WEBHOOK_PREFIX = "/eve/v1/lark";

export type LarkConnectionRecord = {
  id: string;
  organizationId: string;
  domain: LarkDomain;
  appId: string;
  appSecret: string;
  encryptKey: string;
  verificationToken: string;
  botOpenId: string;
  botName: string;
  updatedAt: Date;
};

const CACHE_TTL_MS = 60_000;
const byIdCache = new Map<string, { value: LarkConnectionRecord | null; expiresAt: number }>();

function decodeConnection(row: {
  id: string;
  organizationId: string;
  domain: string;
  appId: string;
  appSecretSealed: string;
  encryptKeySealed: string;
  verificationTokenSealed: string;
  botOpenId: string;
  botName: string;
  updatedAt: Date;
} | null | undefined): LarkConnectionRecord | null {
  if (!row || !isLarkDomain(row.domain)) return null;
  return {
    id: row.id,
    organizationId: row.organizationId,
    domain: row.domain,
    appId: row.appId,
    appSecret: openChannelSecret(row.appSecretSealed),
    encryptKey: openChannelSecret(row.encryptKeySealed),
    verificationToken: openChannelSecret(row.verificationTokenSealed),
    botOpenId: row.botOpenId,
    botName: row.botName,
    updatedAt: row.updatedAt,
  };
}

export async function larkConnectionById(id: string, fresh = false): Promise<LarkConnectionRecord | null> {
  if (!id) return null;
  if (!fresh) {
    const cached = byIdCache.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
  }
  const row = await db.query.larkConnection
    .findFirst({ where: { id } })
    .then((found) => found ?? null);
  const value = decodeConnection(row);
  const expiresAt = Date.now() + CACHE_TTL_MS;
  byIdCache.set(id, { value, expiresAt });
  return value;
}

export function invalidateLarkConnections(appId?: string): void {
  byIdCache.clear();
  invalidateLarkTokenCache(appId);
}

export function larkWebhookUrl(connectionId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const origin = appBaseURL(env);
  if (!origin) return null;
  return new URL(`${LARK_WEBHOOK_PREFIX}/${encodeURIComponent(connectionId)}`, origin).href;
}
