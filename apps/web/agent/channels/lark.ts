import { db, larkMemberOf, larkThreadId, type MessagePart } from "@waka/db";
import { sql } from "drizzle-orm";
import { defineChannel, POST, type RouteHandlerArgs } from "eve/channels";

import { offeredBudget } from "../../lib/aisa-choices";
import { recordAiReadiness } from "../../lib/ai-readiness";
import { inferApprovalLocale } from "../../lib/approval-copy";
import { batchRows, selectedIndices } from "../../lib/batch-selection";
import { withWebhookEvent } from "../../lib/event-log";
import {
  downloadLarkResource,
  replyLarkMessage,
  sendLarkMessage,
  updateLarkCard,
  type LarkApiCredentials,
} from "../../lib/lark-api";
import { LARK_WEBHOOK_PREFIX, larkConnectionById, type LarkConnectionRecord } from "../../lib/lark-connection";
import { verifyAndDecryptLarkWebhook } from "../../lib/lark-crypto";
import type { Locale } from "../../lib/locale";
import {
  clearTrackedInteractions,
  extractPlainMessageText,
  resolveTypedApprovalInput,
  trackOpenedInteraction,
  trackSettledInteraction,
  type ApprovalOption,
  type ApprovalUxState,
} from "../lib/approval-ux";
import { creditNotice } from "../lib/credit-notice";
import { deliverFinalReply, fetchFinalReply } from "../lib/final-reply";
import { currentLarkLink, larkAuth, verifyLarkScheduledRun } from "../lib/lark-auth";
import {
  larkApprovalCard,
  larkMarkdownCard,
  larkProcessingCard,
  larkQuestionCard,
  larkSettledApprovalCard,
  larkSettledQuestionCard,
  larkSignInCard,
  larkSignInEndedCard,
  parseLarkCardAction,
  splitLarkMarkdown,
  type LarkCard,
} from "../lib/lark-cards";
import { decodeLarkFileUrl, larkIntake } from "../lib/lark-intake";
import { failScheduledRun, finishScheduledRun } from "../lib/scheduled-result";
import { scheduledSessionAddress } from "../lib/scheduled-run";
import { applySkillCommand } from "../lib/skill-command";
import { instructionsLocale } from "../lib/connector-sign-in";
import {
  connectedAccountLabel,
  parseConnectorSignIn,
  signInEnding,
  signInLocale,
  signInMember,
  type SignInMember,
} from "../lib/telegram-sign-in";
import { memberScope, record } from "../lib/tool-support";
import { turnFailureNotice } from "../lib/turn-failure";

type TrackedQuestion = {
  messageId: string;
  prompt: string;
  title?: string;
  options: ApprovalOption[];
  locale: Locale;
};

type TrackedSignIn = {
  messageId: string;
  provider: string;
  serviceName: string;
  scope: "personal" | "team";
  connectionId?: string;
  openedAt: string;
  locale: Locale;
  member: SignInMember | null;
};

type LarkChannelState = ApprovalUxState & {
  connectionId: string;
  chatId: string;
  chatType: "p2p" | "group";
  rootId: string;
  replyToMessageId: string;
  openId: string;
  larkBoundAt: string;
  pendingQuestions?: Record<string, TrackedQuestion>;
  connectorSignIns?: Record<string, TrackedSignIn>;
};

export type LarkReceiveTarget = {
  connectionId: string;
  chatId: string;
  chatType: "p2p" | "group";
  rootId: string;
  openId: string;
};

type LarkChannelMetadata = {
  connectionId: string;
  chatId: string;
  chatType: "p2p" | "group";
  rootId: string;
  replyToMessageId: string;
};

type LarkCardCacheEntry = {
  address: string;
  memberId: string;
  openId: string;
  boundAt: string;
  chatId: string;
  chatType: "p2p" | "group";
  rootId: string;
  interactionId: string;
  kind: "approval" | "question";
  prompt: string;
  locale: Locale;
  options?: ApprovalOption[];
  budgetMicros?: string;
};

const EVENT_DEDUP_PREFIX = "lark-event";
const CARD_META_PREFIX = "lark-card";
const BATCH_SEL_PREFIX = "lark-batch-selection";
const CARD_TTL_SQL = sql`now() + interval '24 hours'`;

function initialLarkState(): LarkChannelState {
  return {
    connectionId: "",
    chatId: "",
    chatType: "p2p",
    rootId: "",
    replyToMessageId: "",
    openId: "",
    larkBoundAt: "",
  };
}

export function larkSessionAddress(
  connectionId: string,
  chatId: string,
  rootId: string,
  memberId: string,
  boundAtIso: string,
): string {
  return JSON.stringify([larkThreadId(connectionId, chatId, rootId), memberId, boundAtIso]);
}

function credsOf(conn: LarkConnectionRecord): LarkApiCredentials {
  return { domain: conn.domain, appId: conn.appId, appSecret: conn.appSecret };
}

async function sendLarkCardToChat(
  conn: LarkConnectionRecord,
  target: { chatId: string; chatType: "p2p" | "group"; replyToMessageId?: string },
  card: LarkCard,
  useFinalReplyFetch = false,
): Promise<{ messageId: string }> {
  const options = useFinalReplyFetch ? { fetch: fetchFinalReply } : undefined;
  const content = JSON.stringify(card);
  if (target.chatType === "group" && target.replyToMessageId) {
    return replyLarkMessage(
      credsOf(conn),
      { messageId: target.replyToMessageId, msgType: "interactive", content, replyInThread: true },
      options,
    );
  }
  return sendLarkMessage(
    credsOf(conn),
    { receiveId: target.chatId, receiveIdType: "chat_id", msgType: "interactive", content },
    options,
  );
}

async function sendLarkMarkdownReply(
  conn: LarkConnectionRecord,
  target: { chatId: string; chatType: "p2p" | "group"; replyToMessageId?: string },
  markdown: string,
  useFinalReplyFetch = false,
): Promise<{ messageId: string }> {
  const chunks = splitLarkMarkdown(markdown);
  let lastId = "";
  for (const chunk of chunks) {
    const sent = await sendLarkCardToChat(conn, target, larkMarkdownCard(chunk), useFinalReplyFetch);
    lastId = sent.messageId;
  }
  if (!lastId) throw new Error("Lark reply had no content to send");
  return { messageId: lastId };
}

async function claimEventId(connectionId: string, eventId: string): Promise<boolean> {
  if (!eventId) return true;
  const cacheKey = `${connectionId}:${eventId}`;
  const inserted = await db.execute<{ cache_key: string }>(sql`
    INSERT INTO chat_state_cache (key_prefix, cache_key, value, expires_at)
    VALUES (${EVENT_DEDUP_PREFIX}, ${cacheKey}, '1', ${CARD_TTL_SQL})
    ON CONFLICT (key_prefix, cache_key) DO NOTHING
    RETURNING cache_key
  `, "objects");
  return inserted.length > 0;
}

async function saveCardMeta(connectionId: string, messageId: string, entry: LarkCardCacheEntry): Promise<void> {
  const cacheKey = `${connectionId}:${messageId}`;
  await db.execute(sql`
    INSERT INTO chat_state_cache (key_prefix, cache_key, value, expires_at)
    VALUES (${CARD_META_PREFIX}, ${cacheKey}, ${JSON.stringify(entry)}, ${CARD_TTL_SQL})
    ON CONFLICT (key_prefix, cache_key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at, updated_at = now()
  `);
}

async function readCardMeta(connectionId: string, messageId: string): Promise<LarkCardCacheEntry | null> {
  const cacheKey = `${connectionId}:${messageId}`;
  const rows = await db.execute<{ value: string }>(sql`
    SELECT value FROM chat_state_cache
    WHERE key_prefix = ${CARD_META_PREFIX} AND cache_key = ${cacheKey}
      AND (expires_at IS NULL OR expires_at > now())
  `, "objects");
  if (!rows.length) return null;
  try {
    return JSON.parse(rows[0]!.value) as LarkCardCacheEntry;
  } catch {
    return null;
  }
}

async function deleteCardMeta(connectionId: string, messageId: string): Promise<void> {
  const cacheKey = `${connectionId}:${messageId}`;
  await db.execute(sql`DELETE FROM chat_state_cache WHERE key_prefix = ${CARD_META_PREFIX} AND cache_key = ${cacheKey}`);
}

async function saveBatchSelection(connectionId: string, messageId: string, selected: readonly number[]): Promise<void> {
  const cacheKey = `${connectionId}:${messageId}`;
  await db.execute(sql`
    INSERT INTO chat_state_cache (key_prefix, cache_key, value, expires_at)
    VALUES (${BATCH_SEL_PREFIX}, ${cacheKey}, ${selected.join(",")}, ${CARD_TTL_SQL})
    ON CONFLICT (key_prefix, cache_key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at, updated_at = now()
  `);
}

async function readBatchSelection(connectionId: string, messageId: string): Promise<number[] | null> {
  const cacheKey = `${connectionId}:${messageId}`;
  const rows = await db.execute<{ value: string }>(sql`
    SELECT value FROM chat_state_cache
    WHERE key_prefix = ${BATCH_SEL_PREFIX} AND cache_key = ${cacheKey}
  `, "objects");
  if (!rows.length) return null;
  const raw = rows[0]!.value.trim();
  if (!raw) return [];
  return raw.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

async function deleteBatchSelection(connectionId: string, messageId: string): Promise<void> {
  const cacheKey = `${connectionId}:${messageId}`;
  await db.execute(sql`DELETE FROM chat_state_cache WHERE key_prefix = ${BATCH_SEL_PREFIX} AND cache_key = ${cacheKey}`);
}

function toastResponse(type: "info" | "success" | "warning" | "error", content: string, card?: LarkCard): Response {
  return Response.json({
    toast: { type, content },
    ...(card ? { card: { type: "raw", data: card } } : {}),
  });
}

async function handleCardAction(
  connection: LarkConnectionRecord,
  payload: Record<string, unknown>,
  eventId: string,
  args: RouteHandlerArgs<LarkChannelState>,
): Promise<Response> {
  const event = record(payload.event);
  const operator = record(event?.operator);
  const context = record(event?.context);
  const actionObj = record(event?.action);
  const operatorOpenId = typeof operator?.open_id === "string" ? operator.open_id : "";
  const messageId = typeof context?.open_message_id === "string" ? context.open_message_id : "";
  const action = parseLarkCardAction(actionObj?.value);
  if (!operatorOpenId || !messageId || !action) return Response.json({});

  const member = await larkMemberOf(connection.id, operatorOpenId);
  if (!member) {
    return toastResponse("warning", "Please link your Lark account in Waka first.");
  }

  const meta = await readCardMeta(connection.id, messageId);
  if (!meta || meta.interactionId !== action.interactionId) {
    return toastResponse("info", "This prompt is no longer active.");
  }
  if (meta.openId !== operatorOpenId || meta.memberId !== member.memberId) {
    return toastResponse("warning", "Only the person who requested this can respond.");
  }
  if (!meta.boundAt || meta.boundAt !== member.boundAt.toISOString()) {
    return toastResponse("info", "This prompt is no longer active.");
  }

  // Handle batch row toggle synchronously in the callback response.
  if (action.kind === "batch_toggle") {
    const batch = batchRows(meta.prompt);
    if (!batch || action.itemIndex > batch.rows.length) {
      return toastResponse("info", "This prompt is no longer active.");
    }
    const current = (await readBatchSelection(connection.id, messageId)) ?? selectedIndices("ALL", batch.rows.length)!;
    const next = current.includes(action.itemIndex)
      ? current.filter((i) => i !== action.itemIndex)
      : [...current, action.itemIndex].sort((a, b) => a - b);
    await saveBatchSelection(connection.id, messageId, next);
    const updatedCard = larkApprovalCard({
      interactionId: meta.interactionId,
      prompt: meta.prompt,
      options: meta.options,
      locale: meta.locale,
      selectedBatch: next,
    });
    return Response.json({ card: { type: "raw", data: updatedCard } });
  }

  let optionId: string;
  let extraAuth: Record<string, string> = {};
  if (action.kind === "batch_send" || action.kind === "batch_deny") {
    const selected = (await readBatchSelection(connection.id, messageId)) ?? [];
    if (action.kind === "batch_send" && selected.length === 0) {
      return toastResponse("warning", "Select at least one item first.");
    }
    optionId = action.kind === "batch_send" ? "approve" : "deny";
    extraAuth = {
      batchInteraction: meta.interactionId,
      batchSelection: action.kind === "batch_send" ? selected.join(",") : "NONE",
    };
  } else if (action.kind === "budget") {
    const offer = offeredBudget(meta.prompt);
    if (!offer || String(offer.micros) !== action.budgetMicros) {
      return toastResponse("info", "This budget option is no longer valid.");
    }
    optionId = "approve";
    extraAuth = { budgetInteraction: meta.interactionId, budgetMicros: action.budgetMicros };
  } else {
    optionId = action.optionId;
  }

  const auth = larkAuth(
    member,
    { chatId: meta.chatId, chatType: meta.chatType, rootId: meta.rootId },
    extraAuth,
  );
  args.waitUntil(
    args
      .from(meta.address)
      .respond([{ interactionId: meta.interactionId, optionId }], {
        auth,
        idempotencyKey: eventId || `${messageId}:${action.interactionId}:${optionId}`,
      })
      .catch((error) => console.error("Lark card respond failed", error)),
  );

  return toastResponse("info", "Response recorded.", larkProcessingCard(meta.prompt, meta.locale));
}

async function handleInboundMessage(
  connection: LarkConnectionRecord,
  payload: Record<string, unknown>,
  eventId: string,
  args: RouteHandlerArgs<LarkChannelState>,
): Promise<void> {
  const intake = await larkIntake(payload, connection);
  if (intake.kind === "ignore") return;
  if (intake.kind === "reply") {
    await sendLarkMarkdownReply(
      connection,
      {
        chatId: intake.chatId,
        chatType: intake.chatType,
        replyToMessageId: intake.chatType === "group" ? intake.messageId : undefined,
      },
      intake.text,
    ).catch((error) => console.error("Lark intake reply failed", error));
    return;
  }

  const { member, chatId, chatType, messageId, rootId, content } = intake;
  const boundAtIso = member.boundAt.toISOString();
  const address = larkSessionAddress(connection.id, chatId, rootId, member.memberId, boundAtIso);
  const prepared = await applySkillCommand(content, member.orgId, "lark");
  const auth = larkAuth(member, { chatId, chatType, rootId });
  const replyToMessageId = chatType === "group" ? (rootId || messageId) : "";

  await args.from(address).send(prepared, {
    auth,
    answerText: intake.text || undefined,
    idempotencyKey: eventId || messageId,
    state: {
      connectionId: connection.id,
      chatId,
      chatType,
      rootId,
      replyToMessageId,
      openId: member.larkOpenId,
      larkBoundAt: boundAtIso,
    },
  });
}

async function webhook(request: Request, args: RouteHandlerArgs<LarkChannelState>): Promise<Response> {
  const connectionId = args.params.connectionId;
  if (!connectionId) return new Response("not found", { status: 404 });
  const connection = await larkConnectionById(connectionId);
  if (!connection) return new Response("not found", { status: 404 });

  const rawBody = await request.text();
  const verified = verifyAndDecryptLarkWebhook({
    headers: request.headers,
    rawBody,
    encryptKey: connection.encryptKey,
    verificationToken: connection.verificationToken,
  });
  if (!verified.ok) {
    return new Response("unauthorized", { status: 401 });
  }
  if (verified.kind === "url_verification") {
    return Response.json({ challenge: verified.challenge });
  }

  const { payload } = verified;
  const header = record(payload.header);
  const eventType = typeof header?.event_type === "string" ? header.event_type : "";
  const eventId = typeof header?.event_id === "string" ? header.event_id : "";

  if (eventId) {
    const fresh = await claimEventId(connection.id, eventId);
    if (!fresh) return Response.json({ ok: true });
  }

  if (eventType === "card.action.trigger") {
    return handleCardAction(connection, payload, eventId, args);
  }
  if (eventType === "im.message.receive_v1") {
    args.waitUntil(
      handleInboundMessage(connection, payload, eventId, args).catch((error) =>
        console.error("Lark inbound message dispatch failed", error),
      ),
    );
    return Response.json({ ok: true });
  }

  return Response.json({ ok: true });
}

const channel = defineChannel<LarkChannelState, { state: LarkChannelState }, LarkReceiveTarget, LarkChannelMetadata>({
  turnPolicy: "queue",
  state: initialLarkState(),
  metadata: (state) => ({
    connectionId: state.connectionId,
    chatId: state.chatId,
    chatType: state.chatType,
    rootId: state.rootId,
    replyToMessageId: state.replyToMessageId,
  }),
  audience: ({ state }) => (state.chatType === "p2p" ? "private" : "unknown"),
  context: (state) => ({ state }),
  async fetchFile(url, ctx) {
    const parsed = decodeLarkFileUrl(url);
    if (!parsed) return null;
    const stateConnId = typeof ctx?.state.connectionId === "string" ? ctx.state.connectionId : "";
    if (!stateConnId || parsed.connectionId !== stateConnId) return null;
    const auth = ctx?.session.auth.current;
    if (!(await currentLarkLink(auth, parsed.connectionId))) {
      throw new Error("Your Lark account is no longer linked.");
    }
    const connection = await larkConnectionById(parsed.connectionId);
    if (!connection) throw new Error("Lark workspace is no longer connected.");
    return downloadLarkResource(credsOf(connection), {
      messageId: parsed.messageId,
      fileKey: parsed.fileKey,
      type: parsed.type,
    });
  },
  async deliver(payload, ctx) {
    if (!payload.answers?.length && payload.message !== undefined) {
      const typed = resolveTypedApprovalInput(ctx.state, extractPlainMessageText(payload.message));
      if (typed.kind === "answer") {
        return { answers: [typed.answer], context: payload.context };
      }
      if (typed.kind === "ambiguous") {
        const connection = await larkConnectionById(ctx.state.connectionId);
        if (connection) {
          await sendLarkMarkdownReply(connection, ctx.state, typed.hint).catch(() =>
            console.error("Lark multi-approval hint delivery failed"),
          );
        }
        return undefined;
      }
    }
    return undefined;
  },
  routes: [POST(`${LARK_WEBHOOK_PREFIX}/:connectionId`, withWebhookEvent("lark", webhook))],
  async receive(input, ctx) {
    const occurrence = input.auth?.attributes.scheduledOccurrenceId;
    if (typeof occurrence !== "string") throw new Error("lark_scheduled_only");
    const { connectionId, chatId, chatType, rootId, openId } = input.target;
    const connection = await larkConnectionById(connectionId);
    if (!connection) throw new Error("lark_not_configured");
    const baseAddress = larkThreadId(connectionId, chatId, rootId);
    const sessionAddress = scheduledSessionAddress("lark", baseAddress, input.auth);
    return ctx.from(sessionAddress).send(input.message, {
      ...input,
      state: {
        ...initialLarkState(),
        connectionId,
        chatId,
        chatType,
        rootId,
        replyToMessageId: chatType === "group" && rootId ? rootId : "",
        openId,
        larkBoundAt: typeof input.auth?.attributes.larkBoundAt === "string" ? input.auth.attributes.larkBoundAt : "",
      },
    });
  },
  events: {
    async "interaction.opened"(event, ctx) {
      const state = ctx.channel.state;
      const auth = ctx.session.auth.current;
      if (!(await currentLarkLink(auth, state.connectionId))) return;
      const connection = await larkConnectionById(state.connectionId);
      if (!connection) return;

      const { interactionId, request, subject } = event.data;
      const member = signInMember(auth?.attributes);
      const memberId = typeof auth?.attributes.memberId === "string" ? auth.attributes.memberId : "";
      const sessionAddress = memberId
        ? larkSessionAddress(state.connectionId, state.chatId, state.rootId, memberId, state.larkBoundAt)
        : "";

      if (request.kind === "approval" && typeof request.prompt === "string") {
        if (state.wakaPendingApprovals?.[interactionId]) return;
        const locale = inferApprovalLocale(request.prompt, await signInLocale(member));
        const options = (request.options ?? []).map((opt) => ({
          id: opt.id,
          label: opt.label,
          ...(opt.description ? { description: opt.description } : {}),
          ...(opt.style === "primary" || opt.style === "danger" || opt.style === "default" ? { style: opt.style } : {}),
        }));
        const batch = batchRows(request.prompt);
        const initialBatch = batch ? selectedIndices("ALL", batch.rows.length)! : undefined;
        const card = larkApprovalCard({
          interactionId,
          prompt: request.prompt,
          options,
          locale,
          selectedBatch: initialBatch,
        });
        let messageId: string | undefined;
        try {
          const sent = await sendLarkCardToChat(connection, state, card);
          messageId = sent.messageId;
          if (batch && initialBatch) {
            await saveBatchSelection(state.connectionId, messageId, initialBatch);
          }
          if (sessionAddress && memberId) {
            await saveCardMeta(state.connectionId, messageId, {
              address: sessionAddress,
              memberId,
              openId: state.openId,
              boundAt: state.larkBoundAt,
              chatId: state.chatId,
              chatType: state.chatType,
              rootId: state.rootId,
              interactionId,
              kind: "approval",
              prompt: request.prompt,
              locale,
              options,
            });
          }
        } catch {
          console.error("Lark approval card delivery failed");
        }
        trackOpenedInteraction(
          state,
          { interactionId, kind: "approval", prompt: request.prompt, options, messageId },
          locale,
        );
        return;
      }

      if (request.kind === "sign-in") {
        const signIn = request.signIn;
        const target = parseConnectorSignIn(signIn?.name);
        if (
          !signIn?.url ||
          !target ||
          state.chatType !== "p2p" ||
          signIn.waitsOn !== undefined ||
          (subject && "responseId" in subject)
        ) {
          return;
        }
        if (state.connectorSignIns?.[interactionId]) return;
        const serviceName = signIn.displayName ?? target.service;
        const locale = instructionsLocale(signIn.instructions, serviceName, target.scope) ?? (await signInLocale(member));
        const openedAt = new Date().toISOString();
        try {
          const sent = await sendLarkCardToChat(
            connection,
            state,
            larkSignInCard({ locale, scope: target.scope, service: serviceName, url: signIn.url }),
          );
          state.connectorSignIns = {
            ...state.connectorSignIns,
            [interactionId]: {
              messageId: sent.messageId,
              provider: target.service,
              serviceName,
              scope: target.scope,
              ...(target.connectionId ? { connectionId: target.connectionId } : {}),
              openedAt,
              locale,
              member,
            },
          };
        } catch {
          console.error("Lark connector sign-in card delivery failed");
        }
        return;
      }

      // Generic choice/question prompt (e.g. ask_question) or freeform input.
      const locale = inferApprovalLocale(request.prompt, await signInLocale(member));
      const options: ApprovalOption[] = (request.options ?? []).map((opt) => ({
        id: opt.id,
        label: opt.label,
        ...(opt.description ? { description: opt.description } : {}),
        ...(opt.style === "primary" || opt.style === "danger" || opt.style === "default" ? { style: opt.style } : {}),
      }));
      trackOpenedInteraction(state, { interactionId, kind: request.kind, prompt: request.prompt, options }, locale);
      if (options.length > 0) {
        try {
          const sent = await sendLarkCardToChat(
            connection,
            state,
            larkQuestionCard({ interactionId, prompt: request.prompt, title: request.title, options, locale }),
          );
          state.pendingQuestions = {
            ...state.pendingQuestions,
            [interactionId]: { messageId: sent.messageId, prompt: request.prompt, title: request.title, options, locale },
          };
          if (sessionAddress && memberId) {
            await saveCardMeta(state.connectionId, sent.messageId, {
              address: sessionAddress,
              memberId,
              openId: state.openId,
              boundAt: state.larkBoundAt,
              chatId: state.chatId,
              chatType: state.chatType,
              rootId: state.rootId,
              interactionId,
              kind: "question",
              prompt: request.prompt,
              locale,
              options,
            });
          }
        } catch {
          console.error("Lark question card delivery failed");
        }
      } else if (request.prompt.trim()) {
        await sendLarkMarkdownReply(connection, state, request.prompt).catch(() =>
          console.error("Lark input prompt delivery failed"),
        );
      }
    },

    async "interaction.settled"(event, ctx) {
      const state = ctx.channel.state;
      const { interactionId, outcome, response } = event.data;
      const connection = await larkConnectionById(state.connectionId);

      const approval = trackSettledInteraction(state, interactionId);
      if (approval) {
        if (approval.messageId) {
          await deleteCardMeta(state.connectionId, approval.messageId).catch(() => {});
          if (batchRows(approval.prompt)) {
            await deleteBatchSelection(state.connectionId, approval.messageId).catch(() => {});
          }
          if (connection) {
            await updateLarkCard(credsOf(connection), {
              messageId: approval.messageId,
              card: larkSettledApprovalCard({
                prompt: approval.prompt,
                outcome,
                locale: approval.locale,
              }),
            }).catch(() => console.warn("Lark approval card update failed"));
          }
        }
        return;
      }

      const question = state.pendingQuestions?.[interactionId];
      if (question) {
        const rest = Object.fromEntries(
          Object.entries(state.pendingQuestions ?? {}).filter(([id]) => id !== interactionId),
        );
        state.pendingQuestions = Object.keys(rest).length ? rest : undefined;
        await deleteCardMeta(state.connectionId, question.messageId).catch(() => {});
        if (connection) {
          const selectedId = typeof response?.optionId === "string" ? response.optionId : undefined;
          const selectedLabel = selectedId
            ? question.options.find((o) => o.id === selectedId)?.label
            : typeof response?.text === "string"
              ? response.text
              : undefined;
          await updateLarkCard(credsOf(connection), {
            messageId: question.messageId,
            card: larkSettledQuestionCard({
              prompt: question.prompt,
              title: question.title,
              selectedLabel,
              outcome,
              locale: question.locale,
            }),
          }).catch(() => console.warn("Lark question card update failed"));
        }
        return;
      }

      const signInCard = state.connectorSignIns?.[interactionId];
      if (signInCard) {
        const rest = Object.fromEntries(
          Object.entries(state.connectorSignIns ?? {}).filter(([id]) => id !== interactionId),
        );
        state.connectorSignIns = Object.keys(rest).length ? rest : undefined;
        if (connection) {
          const ending = signInEnding(outcome ?? "failed");
          const account =
            ending === "connected" && signInCard.member
              ? await connectedAccountLabel(
                  signInCard.member,
                  { service: signInCard.provider, scope: signInCard.scope, connectionId: signInCard.connectionId },
                  new Date(signInCard.openedAt),
                )
              : null;
          const endedCard = larkSignInEndedCard({
            locale: signInCard.locale,
            scope: signInCard.scope,
            service: signInCard.serviceName,
            ending,
            account,
          });
          await updateLarkCard(credsOf(connection), {
            messageId: signInCard.messageId,
            card: endedCard,
          }).catch(() =>
            sendLarkCardToChat(connection, state, endedCard).catch(() =>
              console.error("Lark connector sign-in status delivery failed"),
            ),
          );
        }
      }
    },

    async "content.completed"(event, ctx) {
      const { data } = event;
      if (
        data.kind !== "text" ||
        data.phase !== "reply" ||
        typeof data.value !== "string" ||
        !data.value.trim() ||
        data.interrupted
      ) {
        return;
      }
      const text = data.value;
      const state = ctx.channel.state;
      const auth = ctx.session.auth.current;
      const segmentId = auth?.attributes.scheduledSegmentId;
      const connection = await larkConnectionById(state.connectionId);

      if (auth && typeof segmentId === "string") {
        if (!connection || !(await verifyLarkScheduledRun(auth, segmentId))) {
          await finishScheduledRun(segmentId, connection ? "lark_not_linked" : "lark_not_configured");
          return;
        }
        try {
          const { messageId } = await deliverFinalReply("lark", () =>
            sendLarkMarkdownReply(connection, state, text, true),
          );
          const part: MessagePart = {
            type: "tool-post_message",
            toolCallId: messageId,
            state: "output-available",
            input: { text },
            output: { ok: true },
          };
          await finishScheduledRun(segmentId, null, [part]);
        } catch {
          await failScheduledRun(segmentId, "lark_send_failed", async (notice) => {
            if (await verifyLarkScheduledRun(auth, segmentId, "failed")) {
              await sendLarkMarkdownReply(connection, state, notice);
            }
          });
        }
        return;
      }

      if (connection && (await currentLarkLink(auth, state.connectionId))) {
        await deliverFinalReply("lark", () => sendLarkMarkdownReply(connection, state, text, true), {
          userId: auth?.attributes.userId,
          post: async (notice) => {
            if (await currentLarkLink(auth, state.connectionId)) {
              await sendLarkMarkdownReply(connection, state, notice);
            }
          },
        });
      }
    },

    async "turn.settled"({ data }, { channel: ch, session, view }) {
      const state = ch.state;
      clearTrackedInteractions(state);
      state.pendingQuestions = undefined;
      if (data.outcome === "completed") {
        await recordAiReadiness(null).catch(() => console.warn("Could not clear AI Gateway readiness"));
        return;
      }
      const auth = session.auth.current;
      const segmentId = auth?.attributes.scheduledSegmentId;
      const connection = await larkConnectionById(state.connectionId);
      if (auth && typeof segmentId === "string") {
        await failScheduledRun(segmentId, data.error?.code ?? "eve_turn_cancelled", async (notice) => {
          if (connection && (await verifyLarkScheduledRun(auth, segmentId, "failed"))) {
            await sendLarkMarkdownReply(connection, state, notice);
          }
        });
        return;
      }
      if (connection && (await currentLarkLink(auth, state.connectionId))) {
        const notice =
          (await creditNotice(data, memberScope({ current: auth }), { view, sessionId: session.id })) ??
          (await turnFailureNotice(data));
        if (notice) await sendLarkMarkdownReply(connection, state, notice).catch(() => {});
      }
    },

    async "session.ended"({ data }, { channel: ch, session }) {
      const state = ch.state;
      clearTrackedInteractions(state);
      state.pendingQuestions = undefined;
      const auth = session.auth.current ?? session.auth.initiator;
      if (auth?.attributes.scheduledOccurrenceId) return;
      const connection = await larkConnectionById(state.connectionId);
      if (!connection || !(await currentLarkLink(auth, state.connectionId))) return;
      const notice = await turnFailureNotice(data, true);
      if (notice) await sendLarkMarkdownReply(connection, state, notice).catch(() => {});
    },
  },
});

export default channel;
