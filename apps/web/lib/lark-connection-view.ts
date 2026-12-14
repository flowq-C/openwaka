import type { LarkDomain } from "@waka/db";

export type LarkConnectionView = {
  connected: boolean;
  domain: LarkDomain | null;
  appId: string | null;
  botName: string | null;
  connectedAt: string | null;
  canManage: boolean;
  webhookUrl: string | null;
  binding: {
    linked: boolean;
    boundAt: string | null;
  };
};

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

function parseDomain(value: unknown): LarkDomain | null {
  return value === "lark" || value === "feishu" ? value : null;
}

function validWebhookUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export function parseLarkConnection(body: unknown): LarkConnectionView | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const row = body as Record<string, unknown>;
  if (typeof row.connected !== "boolean" || typeof row.canManage !== "boolean") return null;
  const bindingObj =
    row.binding && typeof row.binding === "object" && !Array.isArray(row.binding)
      ? (row.binding as Record<string, unknown>)
      : null;
  const connected = row.connected;
  return {
    connected,
    domain: connected ? parseDomain(row.domain) : null,
    appId: connected ? cleanString(row.appId) : null,
    botName: connected ? cleanString(row.botName) : null,
    connectedAt: connected ? isoOrNull(row.connectedAt) : null,
    canManage: row.canManage,
    webhookUrl: connected && row.canManage ? validWebhookUrl(row.webhookUrl) : null,
    binding: {
      linked: connected && bindingObj?.linked === true,
      boundAt: connected && bindingObj?.linked === true ? isoOrNull(bindingObj.boundAt) : null,
    },
  };
}
