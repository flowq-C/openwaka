import { db, startLarkBinding, tables } from "@waka/db";
import { eq } from "drizzle-orm";

import { json, requireOrgMember } from "@/lib/api/org-context";
import { canLinkChat } from "@/lib/auth/placeholder-email";

type Params = { params: Promise<{ orgId: string }> };

async function ownLarkState(request: Request, { params }: Params) {
  const { orgId } = await params;
  const ctx = await requireOrgMember(request, orgId);
  if (!ctx.ok) return json({ error: ctx.error }, ctx.status);
  const { organizationId, userId } = ctx.actor;
  const [connection, member] = await Promise.all([
    db.query.larkConnection
      .findFirst({
        where: { organizationId },
        columns: { id: true, botName: true, domain: true },
      })
      .then((row) => row ?? null),
    db.query.member
      .findFirst({
        where: { organizationId, userId },
        columns: { id: true },
        with: {
          user: { columns: { email: true, emailVerified: true } },
          larkBinding: { columns: { boundAt: true, larkConnectionId: true } },
        },
      })
      .then((row) => row ?? null),
  ]);
  if (!member) return json({ error: "not_found" }, 404);
  return { connection, member };
}

export async function GET(request: Request, params: Params) {
  const state = await ownLarkState(request, params);
  if (state instanceof Response) return state;
  const { connection, member } = state;
  const linked = Boolean(
    connection && member.larkBinding?.boundAt && member.larkBinding.larkConnectionId === connection.id,
  );
  return json({
    connected: Boolean(connection),
    linked,
    boundAt: linked ? member.larkBinding!.boundAt!.toISOString() : null,
    botName: connection?.botName ?? null,
  });
}

export async function POST(request: Request, params: Params) {
  const state = await ownLarkState(request, params);
  if (state instanceof Response) return state;
  const { connection, member } = state;
  if (!connection) return json({ error: "lark_not_configured" }, 400);
  if (!canLinkChat(member.user)) return json({ error: "email_verification_required" }, 403);
  const { code, expiresAt } = await startLarkBinding(member.id, connection.id);
  return json({
    code,
    expiresAt: expiresAt.toISOString(),
    botName: connection.botName,
  });
}

export async function DELETE(request: Request, params: Params) {
  const state = await ownLarkState(request, params);
  if (state instanceof Response) return state;
  await db.delete(tables.larkBinding).where(eq(tables.larkBinding.memberId, state.member.id));
  return json({ linked: false, boundAt: null });
}
