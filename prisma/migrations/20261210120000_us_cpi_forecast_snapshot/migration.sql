CREATE TABLE "mds"."us_cpi_forecast_snapshot" (
    "target_month" DATE NOT NULL,
    "capture_day" DATE NOT NULL,
    "generated_at" TIMESTAMP(3) NOT NULL,
    "model_hash" VARCHAR(64) NOT NULL,
    "forecast" JSONB NOT NULL,
    CONSTRAINT "us_cpi_forecast_snapshot_pkey" PRIMARY KEY ("target_month", "capture_day")
);
