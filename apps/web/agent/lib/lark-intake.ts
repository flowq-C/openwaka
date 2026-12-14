import {
  consumeLarkCode,
  larkBindCodeIn,
  larkMemberOf,
  resolveLarkMove,
  type LarkMember,
} from "@waka/db";
import type { MessageContent } from "eve/channels";

import { appBaseURL } from "../../lib/auth/origin";
import type { LarkConnectionRecord } from "../../lib/lark-connection";
import { record } from "./tool-support";

type LarkFileDescriptor = {
  kind: "image" | "file";
  fileKey: string;
  filename?: string;
  messageId: string;
};

export type LarkIntakeResult =
  | { kind: "ignore" }
  | { kind: "reply"; text: string; chatId: string; chatType: "p2p" | "group"; messageId: string }
  | {
      kind: "turn";
      member: LarkMember;
      chatId: string;
      chatType: "p2p" | "group";
      messageId: string;
      rootId: string;
      text: string;
      content: MessageContent;
    };

function encodeLarkFileUrl(connectionId: string, file: LarkFileDescriptor): string {
  return `lark-file://${encodeURIComponent(connectionId)}/${encodeURIComponent(file.messageId)}/${file.kind}/${encodeURIComponent(file.fileKey)}`;
}

export function decodeLarkFileUrl(
  url: string,
): { connectionId: string; messageId: string; type: "image" | "file"; fileKey: string } | null {
  if (!url.startsWith("lark-file://")) return null;
  const parts = url.slice("lark-file://".length).split("/");
  if (parts.length !== 4) return null;
  try {
    const [connectionId, messageId, type, fileKey] = parts.map((segment) => decodeURIComponent(segment));
    if (!connectionId || !messageId || !fileKey || (type !== "image" && type !== "file")) return null;
    return { connectionId, messageId, type, fileKey };
  } catch {
    return null;
  }
}

type ParsedMessageBody = {
  text: string;
  files: LarkFileDescriptor[];
  unsupported?: string;
};

function parsePostBody(parsed: Record<string, unknown>, messageId: string): ParsedMessageBody {
  const lines: string[] = [];
  const files: LarkFileDescriptor[] = [];
  const localeBlock =
    (typeof parsed.title === "string" || Array.isArray(parsed.content) ? parsed : null) ??
    record(parsed.zh_cn) ??
    record(parsed.en_us) ??
    record(parsed.ja_jp) ??
    Object.values(parsed).map(record).find((entry) => entry && (typeof entry.title === "string" || Array.isArray(entry.content))) ??
    null;

  if (typeof localeBlock?.title === "string" && localeBlock.title.trim()) {
    lines.push(localeBlock.title.trim());
  }
  const rows = Array.isArray(localeBlock?.content) ? localeBlock.content : [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const parts: string[] = [];
    for (const node of row) {
      const item = record(node);
      if (!item) continue;
      if (item.tag === "text" && typeof item.text === "string") {
        parts.push(item.text);
      } else if (item.tag === "a" && typeof item.text === "string") {
        const href = typeof item.href === "string" ? item.href : "";
        parts.push(href ? `${item.text} (${href})` : item.text);
      } else if (item.tag === "at") {
        const userName = typeof item.user_name === "string" ? item.user_name : "";
        const userId = typeof item.user_id === "string" ? item.user_id : "";
        if (userName) parts.push(`@${userName}`);
        else if (userId) parts.push(`@${userId}`);
      } else if (item.tag === "img" && typeof item.image_key === "string" && item.image_key) {
        files.push({ kind: "image", fileKey: item.image_key, messageId });
      }
    }
    const line = parts.join("").trim();
    if (line) lines.push(line);
  }
  return { text: lines.join("\n").trim(), files };
}

function parseLarkMessageContent(messageType: string, rawContent: string, messageId: string): ParsedMessageBody {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = record(JSON.parse(rawContent));
  } catch {
    parsed = null;
  }
  if (!parsed) return { text: "", files: [] };

  switch (messageType) {
    case "text":
      return { text: typeof parsed.text === "string" ? parsed.text : "", files: [] };
    case "post":
      return parsePostBody(parsed, messageId);
    case "image": {
      const key = typeof parsed.image_key === "string" ? parsed.image_key : "";
      return {
        text: "",
        files: key ? [{ kind: "image", fileKey: key, filename: "image.png", messageId }] : [],
      };
    }
    case "file": {
      const key = typeof parsed.file_key === "string" ? parsed.file_key : "";
      const filename = typeof parsed.file_name === "string" && parsed.file_name.trim() ? parsed.file_name.trim() : "attachment";
      return {
        text: "",
        files: key ? [{ kind: "file", fileKey: key, filename, messageId }] : [],
      };
    }
    default:
      return { text: "", files: [], unsupported: messageType };
  }
}

type MentionEntry = { key: string; openId: string; name?: string };

function parseMentions(raw: unknown): MentionEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: MentionEntry[] = [];
  for (const item of raw) {
    const obj = record(item);
    const id = record(obj?.id);
    if (typeof obj?.key === "string" && typeof id?.open_id === "string") {
      result.push({
        key: obj.key,
        openId: id.open_id,
        name: typeof obj.name === "string" ? obj.name : undefined,
      });
    }
  }
  return result;
}

function stripBotMentions(text: string, mentions: readonly MentionEntry[], botOpenId: string): string {
  let out = text;
  for (const mention of mentions) {
    if (mention.openId === botOpenId) {
      out = out.replaceAll(mention.key, "");
      if (mention.name) {
        out = out.replace(new RegExp(`@${mention.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "");
      }
    } else if (mention.name) {
      out = out.replaceAll(mention.key, `@${mention.name}`);
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

export async function larkIntake(
  eventPayload: Record<string, unknown>,
  connection: LarkConnectionRecord,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LarkIntakeResult> {
  const event = record(eventPayload.event);
  const sender = record(event?.sender);
  const senderId = record(sender?.sender_id);
  const message = record(event?.message);
  if (!event || !sender || !message) return { kind: "ignore" };
  if (sender.sender_type !== "user") return { kind: "ignore" };

  const senderOpenId = typeof senderId?.open_id === "string" ? senderId.open_id : "";
  const chatId = typeof message.chat_id === "string" ? message.chat_id : "";
  const chatTypeRaw = typeof message.chat_type === "string" ? message.chat_type : "";
  const messageId = typeof message.message_id === "string" ? message.message_id : "";
  const messageType = typeof message.message_type === "string" ? message.message_type : "";
  const rawContent = typeof message.content === "string" ? message.content : "";
  if (!senderOpenId || senderOpenId === connection.botOpenId || !chatId || !messageId) return { kind: "ignore" };
  if (chatTypeRaw !== "p2p" && chatTypeRaw !== "group") return { kind: "ignore" };
  const chatType: "p2p" | "group" = chatTypeRaw;

  const mentions = parseMentions(message.mentions);
  if (chatType === "group") {
    const mentionedBot = mentions.some((mention) => mention.openId === connection.botOpenId);
    if (!mentionedBot) return { kind: "ignore" };
  }

  const parsed = parseLarkMessageContent(messageType, rawContent, messageId);
  const text = stripBotMentions(parsed.text, mentions, connection.botOpenId);
  if (parsed.unsupported) {
    return {
      kind: "reply",
      chatId,
      chatType,
      messageId,
      text: "This message type is not supported yet. Please send text, an image, or a file.",
    };
  }
  if (!text && parsed.files.length === 0) return { kind: "ignore" };

  const origin = appBaseURL(env);
  const linkUrl = origin ? new URL("/login?next=%2Fbots", origin).href : null;
  const code = parsed.files.length === 0 ? larkBindCodeIn(text) : null;
  const moveAction =
    parsed.files.length === 0 && /^\/confirm_move$/i.test(text)
      ? ("confirm" as const)
      : parsed.files.length === 0 && /^\/cancel_move$/i.test(text)
        ? ("cancel" as const)
        : null;

  if (code || moveAction) {
    if (chatType !== "p2p") {
      return {
        kind: "reply",
        chatId,
        chatType,
        messageId,
        text: "Please send your link code in a direct message to me instead of a group chat.",
      };
    }
    const outcome = moveAction
      ? await resolveLarkMove(connection.id, senderOpenId, moveAction)
      : await consumeLarkCode(connection.id, senderOpenId, code!);
    if (outcome.status === "confirmation_required") {
      return {
        kind: "reply",
        chatId,
        chatType,
        messageId,
        text: `This Lark account is already linked in ${outcome.currentTeam}. Move it to ${outcome.targetEmail} in ${outcome.targetTeam}? Send /confirm_move within 5 minutes, or /cancel_move to cancel.`,
      };
    }
    if (outcome.status === "move_pending") {
      return {
        kind: "reply",
        chatId,
        chatType,
        messageId,
        text: "A link move is already pending. Send /cancel_move before starting another.",
      };
    }
    if (outcome.status === "cancelled") {
      return { kind: "reply", chatId, chatType, messageId, text: "Account move cancelled." };
    }
    if (outcome.status === "email_verification_required") {
      return {
        kind: "reply",
        chatId,
        chatType,
        messageId,
        text: "Verify your email in Waka before linking Lark.",
      };
    }
    if (outcome.status !== "linked") {
      return {
        kind: "reply",
        chatId,
        chatType,
        messageId,
        text: "This link code is invalid or expired. Generate a new code from Chat apps in Waka.",
      };
    }
    return {
      kind: "reply",
      chatId,
      chatType,
      messageId,
      text: `Linked to Waka for ${outcome.organizationName.trim().replace(/\s+/g, " ")}. You can chat with me here or @mention me in internal groups.`,
    };
  }

  const member = await larkMemberOf(connection.id, senderOpenId);
  if (!member) {
    const suffix = linkUrl ? `\n${linkUrl}` : "";
    return {
      kind: "reply",
      chatId,
      chatType,
      messageId,
      text:
        chatType === "group"
          ? `To use Waka in Lark, generate a one-time link code from Chat apps and send it to me in a direct message first.${suffix}`
          : `To chat with Waka, generate a one-time link code from Chat apps in Waka and send it here first.${suffix}`,
    };
  }

  const rootId =
    chatType === "group"
      ? (typeof message.root_id === "string" && message.root_id ? message.root_id : messageId)
      : "";

  const parts: Array<{ type: "text"; text: string } | { type: "file"; data: string; mediaType: string; filename?: string }> = [];
  if (text) parts.push({ type: "text", text });
  for (const file of parsed.files) {
    parts.push({
      type: "file",
      data: encodeLarkFileUrl(connection.id, file),
      mediaType: file.kind === "image" ? "image/png" : "application/octet-stream",
      ...(file.filename ? { filename: file.filename } : {}),
    });
  }
  const content: MessageContent = parts.length === 1 && parts[0]?.type === "text" ? parts[0].text : parts;

  return {
    kind: "turn",
    member,
    chatId,
    chatType,
    messageId,
    rootId,
    text,
    content,
  };
}
