ALTER TABLE "mds"."us_cpi_forecast_snapshot" RENAME TO "macro_forecast_snapshot";
ALTER TABLE "mds"."macro_forecast_snapshot" RENAME COLUMN "target_month" TO "target_period";
ALTER TABLE "mds"."macro_forecast_snapshot"
    ADD COLUMN "model_key" VARCHAR(16) NOT NULL DEFAULT 'us-cpi',
    DROP CONSTRAINT "us_cpi_forecast_snapshot_pkey";
ALTER TABLE "mds"."macro_forecast_snapshot"
    ALTER COLUMN "model_key" DROP DEFAULT,
    ADD CONSTRAINT "macro_forecast_snapshot_pkey" PRIMARY KEY ("model_key", "target_period", "capture_day");
