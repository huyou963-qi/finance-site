-- Persist ingestion-time share count anomaly diagnostics so blocked sharesOutstanding
-- values never silently fall back in downstream valuation calculations.
ALTER TABLE "mds"."equity_fundamental_snapshot"
ADD COLUMN IF NOT EXISTS "shares_anomaly" JSONB;
