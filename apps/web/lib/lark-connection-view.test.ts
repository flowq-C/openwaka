import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseLarkConnection } from "./lark-connection-view";

describe("parseLarkConnection", () => {
  it("parses connected admin view with webhookUrl and member binding", () => {
    const parsed = parseLarkConnection({
      connected: true,
      domain: "feishu",
      appId: "cli_abc123",
      botName: "Waka Bot",
      connectedAt: "2026-12-14T10:00:00.000Z",
      canManage: true,
      webhookUrl: "https://openwaka.example.com/eve/v1/lark/conn_1",
      binding: { linked: true, boundAt: "2026-12-14T10:05:00.000Z" },
    });
    assert.deepEqual(parsed, {
      connected: true,
      domain: "feishu",
      appId: "cli_abc123",
      botName: "Waka Bot",
      connectedAt: "2026-12-14T10:00:00.000Z",
      canManage: true,
      webhookUrl: "https://openwaka.example.com/eve/v1/lark/conn_1",
      binding: { linked: true, boundAt: "2026-12-14T10:05:00.000Z" },
    });
  });

  it("drops webhookUrl for non-admins and clears stale fields when disconnected", () => {
    const memberView = parseLarkConnection({
      connected: true,
      domain: "lark",
      appId: "cli_abc123",
      botName: "Waka Bot",
      connectedAt: "2026-12-14T10:00:00.000Z",
      canManage: false,
      webhookUrl: "https://openwaka.example.com/eve/v1/lark/conn_1",
      binding: { linked: false, boundAt: null },
    });
    assert.equal(memberView?.webhookUrl, null);
    assert.equal(memberView?.binding.linked, false);

    const disconnected = parseLarkConnection({
      connected: false,
      domain: "lark",
      appId: "cli_stale",
      botName: "Old Bot",
      connectedAt: "2026-12-14T10:00:00.000Z",
      canManage: true,
      webhookUrl: "https://openwaka.example.com/eve/v1/lark/conn_1",
      binding: { linked: true, boundAt: "2026-12-14T10:05:00.000Z" },
    });
    assert.equal(disconnected?.domain, null);
    assert.equal(disconnected?.webhookUrl, null);
    assert.equal(disconnected?.binding.linked, false);
    assert.equal(parseLarkConnection({ bad: true }), null);
  });
});
