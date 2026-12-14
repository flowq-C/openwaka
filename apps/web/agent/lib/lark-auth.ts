import { db, larkMemberOf, type LarkMember } from "@waka/db";

import { larkConnectionById } from "../../lib/lark-connection";
import { memberAuth } from "./whatsapp-auth";

export type LarkChatContext = {
  chatId: string;
  chatType: "p2p" | "group";
  rootId?: string;
};

export function larkAuth(
  member: LarkMember,
  chat: LarkChatContext,
  extra: Record<string, string> = {},
  teamTask = false,
) {
  return memberAuth(
    "waka-lark",
    teamTask ? { orgId: member.orgId, userId: null, memberId: null } : member,
    {
      ...extra,
      larkConnectionId: member.larkConnectionId,
      larkOpenId: member.larkOpenId,
      larkChatId: chat.chatId,
      larkChatType: chat.chatType,
      ...(chat.rootId ? { larkRootId: chat.rootId } : {}),
      larkBoundAt: member.boundAt.toISOString(),
    },
  );
}

/**
 * Re-verify that the team's Lark connection and this member's binding are still live.
 * A channel event or queued turn can outlive an unbind, member removal, or app disconnect.
 */
export async function currentLarkLink(
  auth: { attributes: Record<string, unknown> } | null | undefined,
  expectedConnectionId?: string,
): Promise<boolean> {
  const attrs = auth?.attributes;
  if (!attrs) return false;
  const connectionId = attrs.larkConnectionId;
  const openId = attrs.larkOpenId;
  const orgId = attrs.orgId;
  const boundAt = attrs.larkBoundAt;
  if (
    typeof connectionId !== "string" ||
    typeof openId !== "string" ||
    typeof orgId !== "string" ||
    typeof boundAt !== "string"
  ) {
    return false;
  }
  if (expectedConnectionId && connectionId !== expectedConnectionId) return false;
  const [connection, member] = await Promise.all([
    larkConnectionById(connectionId, true),
    larkMemberOf(connectionId, openId),
  ]);
  if (!connection || connection.organizationId !== orgId || !member) return false;
  return (
    member.orgId === orgId &&
    member.boundAt.toISOString() === boundAt &&
    (!attrs.memberId || member.memberId === attrs.memberId) &&
    (!attrs.userId || member.userId === attrs.userId)
  );
}

export async function verifyLarkScheduledRun(
  auth: { attributes: Record<string, unknown> },
  segmentId: string,
  status: "unknown" | "failed" = "unknown",
): Promise<boolean> {
  const attrs = auth.attributes;
  const connectionId = attrs.larkConnectionId;
  const openId = attrs.larkOpenId;
  if (
    typeof attrs.orgId !== "string" ||
    typeof connectionId !== "string" ||
    typeof openId !== "string" ||
    typeof attrs.threadId !== "string" ||
    typeof attrs.larkBoundAt !== "string"
  ) {
    return false;
  }
  const [segment, connection, member] = await Promise.all([
    db.query.message
      .findFirst({
        where: { id: segmentId, organizationId: attrs.orgId, role: "assistant", status },
        columns: {},
        with: {
          turn: { columns: { createdByUserId: true } },
          chat: { columns: { platform: true, channelId: true, threadRootId: true } },
        },
      })
      .then((row) => row ?? null),
    larkConnectionById(connectionId, true),
    larkMemberOf(connectionId, openId),
  ]);
  return (
    connection !== null &&
    connection.organizationId === attrs.orgId &&
    member !== null &&
    member.orgId === attrs.orgId &&
    segment?.chat.platform === "lark" &&
    segment.chat.channelId === attrs.threadId &&
    segment.chat.threadRootId === member.memberId &&
    segment.turn.createdByUserId === member.userId &&
    member.boundAt.toISOString() === attrs.larkBoundAt
  );
}
