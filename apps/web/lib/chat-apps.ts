import { db, readWhatsappSettings } from "@waka/db";

import { readSlackSettings } from "./slack-config";
import { telegramBotToken } from "./telegram-bot";

export type ChatAppId = "whatsapp" | "telegram" | "slack" | "lark";

export function slackConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(readSlackSettings(env));
}

/** Personal chat apps the deployment's environment sets up. Server only. */
function configuredChatApps(env: NodeJS.ProcessEnv = process.env): ChatAppId[] {
  const apps: ChatAppId[] = [];
  if (readWhatsappSettings(env)) apps.push("whatsapp");
  if (telegramBotToken(env)) apps.push("telegram");
  return apps;
}

/** Chat apps a member can use in the team: the configured ones, plus Slack / Lark when connected. */
export function teamChatApps(slackConnected: boolean, larkConnected = false): ChatAppId[] {
  const apps = configuredChatApps();
  if (slackConnected) apps.push("slack");
  if (larkConnected) apps.push("lark");
  return apps;
}

export async function connectedChatApps(organizationId: string | null) {
  const [slack, lark] = organizationId
    ? await Promise.all([
        db.query.slackConnection.findFirst({ where: { organizationId }, columns: { id: true } }).then((row) => row ?? null),
        db.query.larkConnection.findFirst({ where: { organizationId }, columns: { id: true } }).then((row) => row ?? null),
      ])
    : [null, null];
  return teamChatApps(Boolean(slack), Boolean(lark));
}

const NAMES: Record<ChatAppId, string> = { whatsapp: "WhatsApp", telegram: "Telegram", slack: "Slack", lark: "Lark" };

export function chatAppName(id: ChatAppId) {
  return NAMES[id];
}
