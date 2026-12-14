"use client";

import * as React from "react";
import { Check, Copy, Loader2 } from "lucide-react";

import { ChannelCard, ChannelConnected } from "@/components/channel-card";
import { ChannelCardSkeleton } from "@/components/workbench-loading";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  readLarkConnection,
  saveLarkConnection,
  startLarkLink,
  unbindOrgChannel,
  unlinkLarkAccount,
} from "@/lib/api/real-client";
import { qrCountdown } from "@/lib/channel-view";
import { errorCopyKey } from "@/lib/error-copy";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import { parseLarkConnection, type LarkConnectionView } from "@/lib/lark-connection-view";
import type { Locale } from "@/lib/locale";

function formatSince(iso: string | null, locale: Locale) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : locale === "pt-BR" ? "pt-BR" : "en", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function useLarkConnection(orgId: string | null) {
  const [loaded, setLoaded] = React.useState<{ orgId: string; connection?: LarkConnectionView; error?: TranslationKey }>();
  const [attempt, setAttempt] = React.useState(0);

  const reload = React.useCallback(async () => {
    if (!orgId) return;
    const result = await readLarkConnection(orgId);
    const connection = result.status === 200 ? parseLarkConnection(result.body) : null;
    setLoaded(
      connection
        ? { orgId, connection }
        : { orgId, error: errorCopyKey(result.status === 200 ? "invalid_response" : result.body.error ?? { status: result.status }) },
    );
  }, [orgId]);

  React.useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void readLarkConnection(orgId).then((result) => {
      if (cancelled) return;
      const connection = result.status === 200 ? parseLarkConnection(result.body) : null;
      setLoaded(
        connection
          ? { orgId, connection }
          : { orgId, error: errorCopyKey(result.status === 200 ? "invalid_response" : result.body.error ?? { status: result.status }) },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, attempt]);

  const current = orgId && loaded?.orgId === orgId ? loaded : undefined;
  return {
    connection: current?.connection,
    loadError: current?.error,
    reload,
    retry: () => {
      setLoaded(undefined);
      setAttempt((value) => value + 1);
    },
    update: (connection: LarkConnectionView) => {
      if (orgId) setLoaded({ orgId, connection });
    },
  };
}

function CopyField({ value, label }: { value: string; label: string }) {
  const { t } = useLocale();
  const [copied, setCopied] = React.useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be blocked in non-HTTPS test environments; input remains selectable.
    }
  }

  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <div className="flex items-center gap-2">
        <Input readOnly value={value} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          <span>{copied ? t("larkCopied") : t("larkCopy")}</span>
        </Button>
      </div>
    </div>
  );
}

export function LarkChannelCard({ orgId, locale }: { orgId: string | null; locale: Locale }) {
  const { t } = useLocale();
  const { connection, loadError, reload, retry, update } = useLarkConnection(orgId);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [bindState, setBindState] = React.useState<{
    open: boolean;
    loading: boolean;
    code: string | null;
    expiresAt: string | null;
    error?: TranslationKey;
  }>({ open: false, loading: false, code: null, expiresAt: null });
  const bindReqRef = React.useRef(0);
  const [disconnectOpen, setDisconnectOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<TranslationKey>();

  async function issueBindCode() {
    if (!orgId) return;
    const reqId = ++bindReqRef.current;
    setBindState({ open: true, loading: true, code: null, expiresAt: null, error: undefined });
    const result = await startLarkLink(orgId);
    if (bindReqRef.current !== reqId) return;
    if (result.status === 200 && typeof result.body.code === "string") {
      setBindState({
        open: true,
        loading: false,
        code: result.body.code,
        expiresAt: typeof result.body.expiresAt === "string" ? result.body.expiresAt : null,
      });
    } else {
      setBindState({
        open: true,
        loading: false,
        code: null,
        expiresAt: null,
        error: errorCopyKey(result.body.error ?? { status: result.status }),
      });
    }
  }

  function closeBindDialog() {
    bindReqRef.current += 1;
    setBindState({ open: false, loading: false, code: null, expiresAt: null });
  }

  if (!orgId || (!connection && !loadError)) {
    return <ChannelCardSkeleton />;
  }

  async function disconnect() {
    if (!orgId || busy) return;
    setBusy(true);
    setActionError(undefined);
    const result = await unbindOrgChannel(orgId, "lark");
    setBusy(false);
    setDisconnectOpen(false);
    const next = result.status === 200 ? parseLarkConnection(result.body) : null;
    if (next) update(next);
    else setActionError(errorCopyKey(result.body.error ?? { status: result.status }));
  }

  async function unlinkOwnAccount() {
    if (!orgId || busy) return;
    setBusy(true);
    setActionError(undefined);
    const result = await unlinkLarkAccount(orgId);
    setBusy(false);
    if (result.status === 200 && connection) {
      update({ ...connection, binding: { linked: false, boundAt: null } });
    } else {
      setActionError(errorCopyKey(result.body.error ?? { status: result.status }));
    }
  }

  const since = formatSince(connection?.connectedAt ?? null, locale);
  const domainLabel = connection?.domain === "feishu" ? t("larkDomainFeishu") : t("larkDomainLark");

  return (
    <>
      <ChannelCard
        id="lark"
        status={
          !connection ? (
            <p role="alert">{t(loadError ?? "errorGeneric")}</p>
          ) : connection.connected ? (
            <>
              <ChannelConnected
                label={connection.botName ? t("larkConnectedAs", { bot: connection.botName }) : t("larkConnected")}
                detail={[domainLabel, since].filter(Boolean).join(" · ") || undefined}
              />
              <p>
                {connection.binding.linked ? t("larkAccountLinked") : t("larkAccountNotLinked")}
              </p>
              {actionError ? <p role="alert" className="text-destructive">{t(actionError)}</p> : null}
            </>
          ) : connection.canManage ? (
            <>
              <p>{t("botsPhaseNotBound")}</p>
              <p>{t("larkConnectHint")}</p>
            </>
          ) : (
            <p>{t("larkAskAdmin")}</p>
          )
        }
        action={
          !connection ? (
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              {t("retry")}
            </Button>
          ) : connection.connected ? (
            <>
              {connection.binding.linked ? (
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void unlinkOwnAccount()}>
                  {t("larkUnlinkAccount")}
                </Button>
              ) : (
                <Button type="button" size="sm" disabled={busy} onClick={() => void issueBindCode()}>
                  {t("larkLinkAccount")}
                </Button>
              )}
              {connection.canManage ? (
                <>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfigOpen(true)}>
                    {t("larkSettings")}
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setDisconnectOpen(true)}>
                    {t("botsConfigureRemoveBtn")}
                  </Button>
                </>
              ) : null}
            </>
          ) : connection.canManage ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setConfigOpen(true)}>
              {t("larkConnect")}
            </Button>
          ) : null
        }
      />

      {configOpen && connection ? (
        <LarkConfigDialog
          orgId={orgId}
          connection={connection}
          onSaved={(next) => update(next)}
          onClose={() => setConfigOpen(false)}
        />
      ) : null}

      {bindState.open && connection?.connected ? (
        <LarkBindDialog
          orgId={orgId}
          botName={connection.botName ?? "Lark"}
          loading={bindState.loading}
          code={bindState.code}
          expiresAt={bindState.expiresAt}
          error={bindState.error}
          onRegenerate={() => void issueBindCode()}
          onLinked={() => {
            void reload();
            closeBindDialog();
          }}
          onClose={closeBindDialog}
        />
      ) : null}

      <AlertDialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("larkDisconnectTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("larkDisconnectHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void disconnect()}>
              {t("botsConfigureRemoveBtn")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function LarkConfigDialog({
  orgId,
  connection,
  onSaved,
  onClose,
}: {
  orgId: string;
  connection: LarkConnectionView;
  onSaved: (next: LarkConnectionView) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [domain, setDomain] = React.useState<"lark" | "feishu">(connection.domain ?? "lark");
  const [appId, setAppId] = React.useState(connection.appId ?? "");
  const [appSecret, setAppSecret] = React.useState("");
  const [encryptKey, setEncryptKey] = React.useState("");
  const [verificationToken, setVerificationToken] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<TranslationKey>();
  const [savedNotice, setSavedNotice] = React.useState(false);
  const [webhookUrl, setWebhookUrl] = React.useState(connection.webhookUrl);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(undefined);
    setSavedNotice(false);
    const result = await saveLarkConnection(orgId, {
      domain,
      appId: appId.trim(),
      appSecret: appSecret.trim(),
      encryptKey: encryptKey.trim(),
      verificationToken: verificationToken.trim(),
    });
    setSaving(false);
    const next = result.status === 200 ? parseLarkConnection(result.body) : null;
    if (next) {
      onSaved(next);
      setWebhookUrl(next.webhookUrl);
      setAppSecret("");
      setEncryptKey("");
      setVerificationToken("");
      setSavedNotice(true);
    } else {
      setError(errorCopyKey(result.body.error ?? { status: result.status }));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t("larkDialogTitle")}</DialogTitle>
          <DialogDescription>{t("larkDialogDesc")}</DialogDescription>
        </DialogHeader>

        {webhookUrl ? (
          <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
            <CopyField value={webhookUrl} label={t("larkWebhookUrlLabel")} />
            <p className="text-xs text-muted-foreground">{t("larkWebhookUrlHint")}</p>
          </div>
        ) : null}

        <form onSubmit={(e) => void onSubmit(e)} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">{t("larkDomainLabel")}</label>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant={domain === "lark" ? "default" : "outline"}
                onClick={() => setDomain("lark")}
              >
                {t("larkDomainLark")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={domain === "feishu" ? "default" : "outline"}
                onClick={() => setDomain("feishu")}
              >
                {t("larkDomainFeishu")}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lark-app-id" className="text-xs font-medium text-foreground">App ID</label>
            <Input
              id="lark-app-id"
              required
              autoComplete="off"
              placeholder="cli_xxxxxxxxxxxxxxxx"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lark-app-secret" className="text-xs font-medium text-foreground">App Secret</label>
            <Input
              id="lark-app-secret"
              type="password"
              required
              autoComplete="new-password"
              placeholder={t("larkSecretPlaceholder")}
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lark-encrypt-key" className="text-xs font-medium text-foreground">Encrypt Key</label>
            <Input
              id="lark-encrypt-key"
              type="password"
              required
              autoComplete="new-password"
              placeholder={t("larkEncryptKeyPlaceholder")}
              value={encryptKey}
              onChange={(e) => setEncryptKey(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lark-verification-token" className="text-xs font-medium text-foreground">Verification Token</label>
            <Input
              id="lark-verification-token"
              type="password"
              required
              autoComplete="new-password"
              placeholder={t("larkVerificationTokenPlaceholder")}
              value={verificationToken}
              onChange={(e) => setVerificationToken(e.target.value)}
            />
          </div>

          {error ? <p role="alert" className="text-sm text-destructive">{t(error)}</p> : null}
          {savedNotice ? <p role="status" className="text-sm font-medium text-success">{t("larkSavedNotice")}</p> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("close")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {t("larkSaveAndVerify")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LarkBindDialog({
  orgId,
  botName,
  loading,
  code,
  expiresAt,
  error,
  onRegenerate,
  onLinked,
  onClose,
}: {
  orgId: string;
  botName: string;
  loading: boolean;
  code: string | null;
  expiresAt: string | null;
  error?: TranslationKey;
  onRegenerate: () => void;
  onLinked: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [now, setNow] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  React.useEffect(() => {
    if (!code) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void readLarkConnection(orgId).then((res) => {
        if (cancelled || res.status !== 200) return;
        const parsed = parseLarkConnection(res.body);
        if (parsed?.binding.linked) onLinked();
      });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [code, orgId, onLinked]);

  const remaining = qrCountdown(expiresAt, now);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t("larkBindTitle")}</DialogTitle>
          <DialogDescription>{t("larkBindDesc", { bot: botName })}</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>{t("larkGeneratingCode")}</span>
          </div>
        ) : error ? (
          <p role="alert" className="text-sm text-destructive">{t(error)}</p>
        ) : code ? (
          <div className="space-y-3">
            <CopyField value={code} label={t("larkBindCodeLabel")} />
            {remaining ? (
              <p className="text-xs text-muted-foreground">{t("larkBindExpiresIn", { time: remaining })}</p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onRegenerate} disabled={loading}>
            {t("larkRegenerateCode")}
          </Button>
          <Button type="button" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
