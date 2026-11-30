CREATE TABLE "mds"."issuer_financial_report" (
  "cik" BIGINT NOT NULL,
  "frequency" VARCHAR(2) NOT NULL,
  "period_start" DATE NOT NULL,
  "period_end" DATE NOT NULL,
  "accession" VARCHAR(20) NOT NULL,
  "filed_at" DATE NOT NULL,
  "form" VARCHAR(8) NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "taxonomy" VARCHAR(12) NOT NULL,
  "fields" JSONB NOT NULL,
  CONSTRAINT "issuer_financial_report_pkey" PRIMARY KEY ("cik", "frequency", "period_start", "period_end", "accession"),
  CONSTRAINT "issuer_financial_report_period_check" CHECK (
    "cik" > 0 AND "frequency" IN ('FY','H','Q') AND "period_start" <= "period_end" AND "period_end" <= "filed_at"
    AND "currency" ~ '^[A-Z]{3}$' AND "accession" ~ '^[0-9]{10}-[0-9]{2}-[0-9]{6}$'
    AND "taxonomy" IN ('us-gaap','ifrs-full') AND jsonb_typeof("fields") = 'object'
  )
);

CREATE INDEX "issuer_financial_report_latest_idx"
  ON "mds"."issuer_financial_report" ("cik", "frequency", "period_end" DESC, "filed_at" DESC);

CREATE TABLE "mds"."issuer_financial_refresh" (
  "cik" BIGINT NOT NULL,
  "accession" VARCHAR(20) NOT NULL,
  "form" VARCHAR(8) NOT NULL,
  "filed_at" DATE NOT NULL,
  "next_attempt_at" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "result" VARCHAR(20),
  CONSTRAINT "issuer_financial_refresh_pkey" PRIMARY KEY ("cik", "accession")
);

CREATE INDEX "issuer_financial_refresh_next_idx"
  ON "mds"."issuer_financial_refresh" ("next_attempt_at", "filed_at");
