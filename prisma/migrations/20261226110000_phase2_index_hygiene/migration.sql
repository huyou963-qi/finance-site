-- Phase 2: 补齐热路径索引并移除与 @@unique 完全重合或严格左前缀冗余的索引

-- 1. 热路径缺失索引
CREATE INDEX IF NOT EXISTS "User_email_idx" ON "public"."User"("email");
CREATE INDEX IF NOT EXISTS "User_email_lower_idx" ON "public"."User"(LOWER("email")) WHERE "email" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "Session_expiresAt_idx" ON "public"."Session"("expiresAt");
CREATE INDEX IF NOT EXISTS "PendingRegistration_expiresAt_idx" ON "public"."PendingRegistration"("expiresAt");

-- 2. 移除与 @@unique 重复或严格左前缀冗余的索引，降低大表写入放大与内存占用
DROP INDEX IF EXISTS "mds"."MacroObservation_instrument_id_obs_date_idx";
DROP INDEX IF EXISTS "mds"."Bar_instrument_id_timeframe_opened_at_idx";
DROP INDEX IF EXISTS "mds"."equity_split_symbol_ex_date_idx";
DROP INDEX IF EXISTS "mds"."backtest_nav_run_id_date_idx";
DROP INDEX IF EXISTS "mds"."macro_regime_date_idx";
DROP INDEX IF EXISTS "mds"."equity_fundamental_snapshot_symbol_idx";
DROP INDEX IF EXISTS "public"."company_operating_brief_symbol_idx";
DROP INDEX IF EXISTS "mds"."release_package_member_package_id_idx";
DROP INDEX IF EXISTS "public"."usage_daily_agg_date_idx";
DROP INDEX IF EXISTS "public"."usage_article_daily_agg_date_idx";
