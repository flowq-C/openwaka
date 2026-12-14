---
id: channel-lark
title: Waka in Lark and Feishu
summary: Connecting a team custom Lark or Feishu app in Chat apps, linking each member with a one-time code, and chatting with Waka in direct messages and internal groups.
category: chat-apps
visibility: public
status: shipped
coversTools: []
coversSkills: []
coversChannels: [lark]
ownerDoc: docs/channels.md
---

## What it does

A team admin connects the team's own Lark (international) or Feishu (China) custom app from Chat apps using its App ID, App Secret, Encrypt Key, and Verification Token. Once connected, each member links their Lark account with a one-time code and can chat with Waka in direct messages or by @mentioning the bot in internal team groups.

Waka replies in Markdown cards, supports interactive approval, choice, and connector sign-in cards, exchanges files and images up to 25 MB, and delivers scheduled tasks back to the linked Lark conversation.

## Availability and prerequisites

- A team admin must configure a custom Lark or Feishu app with bot capability enabled, HTTP callbacks, and encryption turned on.
- Each team connects one Lark or Feishu app, and each app can belong to only one team.
- Every member who wants to chat with Waka in Lark needs a verified email address in Waka and must link their Lark account using a one-time link code from Chat apps.

## How to use it

1. In Chat apps, a team admin selects Configure Lark, picks Lark (International) or Feishu (China), enters the app credentials, and saves them. Waka validates the bot immediately and shows the team's callback URL.
2. In the Lark or Feishu developer console, paste that callback URL into both Event Subscriptions (subscribing to message receive events) and Card Callbacks in HTTP callback mode with encryption enabled.
3. Each member clicks Link account in Chat apps to generate a 10-minute one-time code and sends that code to the bot in a direct message.
4. Once linked, message the bot directly for private tasks or @mention it in an internal group chat for team discussions.

## Limits and boundaries

- External groups (chats that include people outside the organization) cannot access team connectors, team memory, team files, or scheduled tasks.
- Only the member who triggered an approval or choice card can confirm or cancel it. Standalone typed replies (such as yes, no, approve, or cancel) also resolve a single open approval.
- One-time link codes must be sent in a direct message to the bot, never in a group chat. Unlinking a member or disconnecting the team app stops replies immediately.
- Inbound and outbound files and images are limited to 25 MB each.

## Common misconceptions

- "Anyone in the Lark workspace can use Waka automatically without linking." Each member links their own Lark account once with a one-time code so permissions, personal connectors, and private files stay tied to the right person.
- "Lark requires a separate always-on relay server." OpenWaka connects directly through encrypted HTTP callbacks, so no extra relay process is required.
