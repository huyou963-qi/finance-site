ALTER TABLE "public"."User" ADD COLUMN IF NOT EXISTS "admin_totp_last_step" INTEGER;
