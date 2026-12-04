CREATE TABLE "mds"."nfp_release_snapshot" (
    "target_month" DATE NOT NULL PRIMARY KEY,
    "release_at" TIMESTAMP(3) NOT NULL,
    "calendar_checked_at" TIMESTAMP(3) NOT NULL,
    "captured_at" TIMESTAMP(3),
    "forecast" JSONB,
    "actual" DOUBLE PRECISION,
    CONSTRAINT "nfp_snapshot_before_release" CHECK ("captured_at" < "release_at"),
    CONSTRAINT "nfp_snapshot_complete" CHECK (("captured_at" IS NULL) = ("forecast" IS NULL))
);

CREATE TABLE "mds"."nfp_consensus_observation" (
    "target_month" DATE NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "source" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    PRIMARY KEY ("target_month", "observed_at", "source")
);
