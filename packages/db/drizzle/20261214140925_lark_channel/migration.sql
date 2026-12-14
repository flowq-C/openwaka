CREATE TABLE "lark_binding" (
	"memberId" text PRIMARY KEY,
	"larkConnectionId" text NOT NULL,
	"larkOpenId" text,
	"codeHash" text,
	"codeExpiresAt" timestamp(3),
	"boundAt" timestamp(3),
	CONSTRAINT "lark_binding_code_check" CHECK ((("codeHash" IS NULL) = ("codeExpiresAt" IS NULL))),
	CONSTRAINT "lark_binding_linked_check" CHECK ((("larkOpenId" IS NULL) = ("boundAt" IS NULL))),
	CONSTRAINT "lark_binding_state_check" CHECK ((("larkOpenId" IS NOT NULL) OR ("codeHash" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "lark_connection" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"domain" text DEFAULT 'lark' NOT NULL,
	"appId" text NOT NULL,
	"appSecretSealed" text NOT NULL,
	"encryptKeySealed" text NOT NULL,
	"verificationTokenSealed" text NOT NULL,
	"botOpenId" text NOT NULL,
	"botName" text NOT NULL,
	"createdById" text,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL,
	CONSTRAINT "lark_connection_domain_check" CHECK ((domain = ANY (ARRAY['lark'::text, 'feishu'::text])))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "lark_binding_codeHash_key" ON "lark_binding" ("codeHash");--> statement-breakpoint
CREATE UNIQUE INDEX "lark_binding_connection_openId_key" ON "lark_binding" ("larkConnectionId","larkOpenId");--> statement-breakpoint
CREATE UNIQUE INDEX "lark_connection_organizationId_key" ON "lark_connection" ("organizationId");--> statement-breakpoint
CREATE UNIQUE INDEX "lark_connection_domain_appId_key" ON "lark_connection" ("domain","appId");--> statement-breakpoint
ALTER TABLE "lark_binding" ADD CONSTRAINT "lark_binding_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "member"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "lark_binding" ADD CONSTRAINT "lark_binding_larkConnectionId_fkey" FOREIGN KEY ("larkConnectionId") REFERENCES "lark_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "lark_connection" ADD CONSTRAINT "lark_connection_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "lark_connection" ADD CONSTRAINT "lark_connection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;