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

/** Always reads live DB state so multi-instance credential updates and disconnects take effect immediately. */
export async function larkConnectionById(id: string): Promise<LarkConnectionRecord | null> {
  if (!id) return null;
  const row = await db.query.larkConnection
    .findFirst({ where: { id } })
    .then((found) => found ?? null);
  return decodeConnection(row);
}

export function invalidateLarkConnections(appId?: string): void {
  invalidateLarkTokenCache(appId);
}

export function larkWebhookUrl(connectionId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const origin = appBaseURL(env);
  if (!origin) return null;
  return new URL(`${LARK_WEBHOOK_PREFIX}/${encodeURIComponent(connectionId)}`, origin).href;
}
