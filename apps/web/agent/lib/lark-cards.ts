import { offeredBudget } from "../../lib/aisa-choices";
import {
  APPROVAL_COPY,
  localizeApprovalOptionLabel,
  localizeApprovalOutcome,
} from "../../lib/approval-copy";
import { batchCopy, batchRows } from "../../lib/batch-selection";
import type { Locale } from "../../lib/locale";
import type { ApprovalOption } from "./approval-ux";

const MAX_MARKDOWN_CHUNK = 24_000;

export type LarkCard = Record<string, unknown>;

/** Split a long Markdown reply into Lark card-safe chunks. */
export function splitLarkMarkdown(markdown: string, maxChars = MAX_MARKDOWN_CHUNK): string[] {
  const trimmed = markdown.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];
  const chunks: string[] = [];
  let rest = trimmed;
  while (rest.length > maxChars) {
    let split = rest.lastIndexOf("\n\n", maxChars);
    if (split < maxChars * 0.5) split = rest.lastIndexOf("\n", maxChars);
    if (split < maxChars * 0.5) split = maxChars;
    chunks.push(rest.slice(0, split).trim());
    rest = rest.slice(split).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/** Schema 2.0 markdown reply card. */
export function larkMarkdownCard(markdown: string): LarkCard {
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    body: {
      elements: [{ tag: "markdown", content: markdown }],
    },
  };
}

function buttonType(style?: string): "primary" | "danger" | "default" {
  if (style === "primary") return "primary";
  if (style === "danger") return "danger";
  return "default";
}

function callbackButton(label: string, value: Record<string, unknown>, style?: string) {
  return {
    tag: "button",
    text: { tag: "plain_text", content: label.slice(0, 64) },
    type: buttonType(style),
    behaviors: [{ type: "callback", value }],
  };
}

function openUrlButton(label: string, url: string) {
  return {
    tag: "button",
    text: { tag: "plain_text", content: label.slice(0, 64) },
    type: "primary",
    behaviors: [{ type: "open_url", default_url: url, pc_url: "", ios_url: "", android_url: "" }],
  };
}

const HEADER_TITLES = {
  approval: { en: "Approval required", zh: "需要确认", "pt-BR": "Aprovação necessária" },
  question: { en: "Quick question", zh: "请选择", "pt-BR": "Escolha uma opção" },
  processing: { en: "Processing your response…", zh: "正在处理你的选择…", "pt-BR": "Processando sua resposta…" },
} as const;

export function larkApprovalCard(input: {
  interactionId: string;
  prompt: string;
  options?: readonly ApprovalOption[];
  locale: Locale;
  selectedBatch?: readonly number[];
}): LarkCard {
  const { interactionId, prompt, options = [], locale, selectedBatch } = input;
  const batch = batchRows(prompt);
  const elements: Record<string, unknown>[] = [{ tag: "markdown", content: prompt.slice(0, 12_000) }];

  if (batch && selectedBatch) {
    const copy = batchCopy[locale];
    for (let i = 0; i < batch.rows.length; i++) {
      const idx = i + 1;
      const checked = selectedBatch.includes(idx);
      const summary = `${checked ? "✓ " : "✗ "}${idx}. ${batch.rows[i]!.split(" — ")[0]}`.slice(0, 64);
      elements.push(
        callbackButton(
          summary,
          { waka_action: "batch_toggle", interaction_id: interactionId, item_index: idx },
          checked ? "primary" : "default",
        ),
      );
    }
    if (selectedBatch.length > 0) {
      elements.push(
        callbackButton(
          `${copy.send} (${selectedBatch.length})`,
          { waka_action: "batch_send", interaction_id: interactionId },
          "primary",
        ),
      );
    }
    elements.push(
      callbackButton(copy.deny, { waka_action: "batch_deny", interaction_id: interactionId }, "danger"),
    );
  } else {
    const offer = offeredBudget(prompt);
    for (const option of options) {
      const label = localizeApprovalOptionLabel(option, locale);
      elements.push(
        callbackButton(
          label,
          { waka_action: "approval", interaction_id: interactionId, option_id: option.id },
          option.style,
        ),
      );
      if (offer && option.id === "approve") {
        elements.push(
          callbackButton(
            offer.label,
            {
              waka_action: "budget",
              interaction_id: interactionId,
              option_id: "approve",
              budget_micros: String(offer.micros),
            },
            "default",
          ),
        );
      }
    }
  }

  elements.push({
    tag: "markdown",
    content: `*${APPROVAL_COPY[locale].waitingStatus}*`,
  });

  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: "orange",
      title: { tag: "plain_text", content: HEADER_TITLES.approval[locale] },
    },
    body: { elements },
  };
}

export function larkProcessingCard(prompt: string, locale: Locale): LarkCard {
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: HEADER_TITLES.approval[locale] },
    },
    body: {
      elements: [
        { tag: "markdown", content: prompt.slice(0, 12_000) },
        { tag: "markdown", content: `⏳ *${HEADER_TITLES.processing[locale]}*` },
      ],
    },
  };
}

export function larkSettledApprovalCard(input: {
  prompt: string;
  outcome: string | undefined;
  locale: Locale;
  answeredBy?: string;
}): LarkCard {
  const { prompt, outcome, locale, answeredBy } = input;
  const statusText = localizeApprovalOutcome(outcome, locale, answeredBy);
  const template = outcome === "accepted" ? "green" : outcome === "declined" ? "red" : "grey";
  const icon = outcome === "accepted" ? "✅" : outcome === "declined" ? "⛔" : "ℹ️";
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template,
      title: { tag: "plain_text", content: statusText.slice(0, 80) },
    },
    body: {
      elements: [
        { tag: "markdown", content: prompt.slice(0, 12_000) },
        { tag: "markdown", content: `${icon} **${statusText}**` },
      ],
    },
  };
}

export function larkQuestionCard(input: {
  interactionId: string;
  prompt: string;
  title?: string;
  options: readonly ApprovalOption[];
  locale: Locale;
}): LarkCard {
  const { interactionId, prompt, title, options, locale } = input;
  const elements: Record<string, unknown>[] = [{ tag: "markdown", content: prompt.slice(0, 12_000) }];
  for (const option of options) {
    elements.push(
      callbackButton(
        option.label,
        { waka_action: "input", interaction_id: interactionId, option_id: option.id },
        option.style,
      ),
    );
  }
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: (title || HEADER_TITLES.question[locale]).slice(0, 80) },
    },
    body: { elements },
  };
}

export function larkSettledQuestionCard(input: {
  prompt: string;
  title?: string;
  selectedLabel?: string;
  outcome: string | undefined;
  locale: Locale;
}): LarkCard {
  const { prompt, title, selectedLabel, outcome, locale } = input;
  const summary = selectedLabel
    ? `✅ **${selectedLabel}**`
    : `ℹ️ **${localizeApprovalOutcome(outcome, locale)}**`;
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: selectedLabel ? "green" : "grey",
      title: { tag: "plain_text", content: (title || HEADER_TITLES.question[locale]).slice(0, 80) },
    },
    body: {
      elements: [
        { tag: "markdown", content: prompt.slice(0, 12_000) },
        { tag: "markdown", content: summary },
      ],
    },
  };
}

type SignInScope = "personal" | "team";
type SignInEnding = "connected" | "cancelled" | "expired" | "failed";

const SIGN_IN_TEXT: Record<Locale, {
  title: Record<SignInScope, (service: string) => string>;
  body: Record<SignInScope, string>;
  note: Record<SignInScope, string>;
  button: (service: string) => string;
  scopeName: Record<SignInScope, string>;
  ended: Record<SignInEnding, (service: string) => string>;
  next: Record<SignInEnding, string>;
}> = {
  zh: {
    title: { personal: (s) => `连接你的 ${s} 账号`, team: (s) => `为团队连接 ${s}` },
    body: {
      personal: "点击下方按钮完成授权，连接后我会继续完成刚才的请求。",
      team: "点击下方按钮，使用团队管理员身份在网页端完成授权。",
    },
    note: { personal: "链接 1 小时内有效，仅限本人使用，请勿转发。", team: "链接 1 小时内有效。" },
    button: (s) => `连接 ${s}`,
    scopeName: { personal: "个人账号", team: "团队账号" },
    ended: {
      connected: (s) => `${s} 已连接`,
      cancelled: (s) => `已取消连接 ${s}`,
      expired: (s) => `连接 ${s} 的链接已过期`,
      failed: (s) => `未能连接 ${s}`,
    },
    next: {
      connected: "正在继续处理你刚才的请求…",
      cancelled: "需要时随时让我重新发送链接。",
      expired: "需要时随时让我重新发送链接。",
      failed: "可以重试，或在网页端「集成」页面完成连接。",
    },
  },
  en: {
    title: { personal: (s) => `Connect your ${s} account`, team: (s) => `Connect ${s} for the team` },
    body: {
      personal: "Click the button below to authorize. Once connected, I will pick up where we left off.",
      team: "Click the button below and sign in to the web app as a team admin to authorize.",
    },
    note: { personal: "This link works for 1 hour and is only for you — do not forward it.", team: "This link works for 1 hour." },
    button: (s) => `Connect ${s}`,
    scopeName: { personal: "Personal account", team: "Team account" },
    ended: {
      connected: (s) => `${s} connected`,
      cancelled: (s) => `${s} connection cancelled`,
      expired: (s) => `The ${s} link expired`,
      failed: (s) => `Couldn't connect ${s}`,
    },
    next: {
      connected: "Picking up your request now…",
      cancelled: "Ask me again whenever you need it.",
      expired: "Ask me for a new link whenever you need it.",
      failed: "Try again, or connect it from Integrations in the web app.",
    },
  },
  "pt-BR": {
    title: { personal: (s) => `Conecte sua conta ${s}`, team: (s) => `Conecte ${s} para a equipe` },
    body: {
      personal: "Clique no botão abaixo para autorizar. Assim que conectar, continuo de onde paramos.",
      team: "Clique no botão abaixo e entre no app web como administrador da equipe para autorizar.",
    },
    note: { personal: "O link vale por 1 hora e é só para você — não encaminhe.", team: "O link vale por 1 hora." },
    button: (s) => `Conectar ${s}`,
    scopeName: { personal: "Conta pessoal", team: "Conta da equipe" },
    ended: {
      connected: (s) => `${s} conectado`,
      cancelled: (s) => `Conexão com ${s} cancelada`,
      expired: (s) => `O link do ${s} expirou`,
      failed: (s) => `Não foi possível conectar ${s}`,
    },
    next: {
      connected: "Continuando seu pedido agora…",
      cancelled: "Peça novamente quando precisar.",
      expired: "Peça um novo link quando precisar.",
      failed: "Tente novamente ou conecte pela página Integrações no app web.",
    },
  },
};

export function larkSignInCard(input: { locale: Locale; scope: SignInScope; service: string; url: string }): LarkCard {
  const copy = SIGN_IN_TEXT[input.locale];
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template: "blue",
      title: { tag: "plain_text", content: copy.title[input.scope](input.service) },
    },
    body: {
      elements: [
        { tag: "markdown", content: copy.body[input.scope] },
        openUrlButton(copy.button(input.service), input.url),
        { tag: "markdown", content: `*${copy.note[input.scope]}*` },
      ],
    },
  };
}

export function larkSignInEndedCard(input: {
  locale: Locale;
  scope: SignInScope;
  service: string;
  ending: SignInEnding;
  account?: string | null;
}): LarkCard {
  const copy = SIGN_IN_TEXT[input.locale];
  const lines: string[] = [];
  if (input.ending === "connected") {
    lines.push(input.account ? `**${input.account}** · ${copy.scopeName[input.scope]}` : copy.scopeName[input.scope]);
  }
  lines.push(copy.next[input.ending]);
  const template = input.ending === "connected" ? "green" : input.ending === "failed" ? "red" : "grey";
  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      template,
      title: { tag: "plain_text", content: copy.ended[input.ending](input.service) },
    },
    body: {
      elements: [{ tag: "markdown", content: lines.join("\n\n") }],
    },
  };
}

export type LarkCardAction =
  | { kind: "approval"; interactionId: string; optionId: string }
  | { kind: "budget"; interactionId: string; optionId: "approve"; budgetMicros: string }
  | { kind: "batch_toggle"; interactionId: string; itemIndex: number }
  | { kind: "batch_send"; interactionId: string }
  | { kind: "batch_deny"; interactionId: string }
  | { kind: "input"; interactionId: string; optionId: string };

export function parseLarkCardAction(value: unknown): LarkCardAction | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const action = v.waka_action;
  const interactionId = v.interaction_id;
  if (typeof action !== "string" || typeof interactionId !== "string" || !interactionId) return null;
  if (action === "approval" || action === "input") {
    if (typeof v.option_id !== "string" || !v.option_id) return null;
    return { kind: action, interactionId, optionId: v.option_id };
  }
  if (action === "budget") {
    if (v.option_id !== "approve" || typeof v.budget_micros !== "string" || !/^[1-9]\d*$/.test(v.budget_micros)) {
      return null;
    }
    return { kind: "budget", interactionId, optionId: "approve", budgetMicros: v.budget_micros };
  }
  if (action === "batch_toggle") {
    const idx = Number(v.item_index);
    if (!Number.isInteger(idx) || idx < 1 || idx > 50) return null;
    return { kind: "batch_toggle", interactionId, itemIndex: idx };
  }
  if (action === "batch_send" || action === "batch_deny") {
    return { kind: action, interactionId };
  }
  return null;
}
