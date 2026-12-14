-- 13F 机构持仓底座演进（Phase 1）：
-- 1. 复用既有 mds.institutional_holding，新增 put_call 列并将唯一键扩为 (accession, cusip, put_call)，
--    既有普通股行默认 put_call=''，量化因子链路 100% 向前兼容。
-- 2. 新增三张轻量元信息/主档表：institutional_manager、institutional_filing、sec_cusip_security。

ALTER TABLE "mds"."institutional_holding"
  ADD COLUMN IF NOT EXISTS "put_call" VARCHAR(8) NOT NULL DEFAULT '';

DROP INDEX IF EXISTS "mds"."institutional_holding_accession_cusip_key";

CREATE UNIQUE INDEX IF NOT EXISTS "institutional_holding_accession_cusip_put_call_key"
  ON "mds"."institutional_holding"("accession", "cusip", "put_call");

-- 13F 买方机构主档（严格按 SEC 10 位补零 CIK 一一对应）
CREATE TABLE IF NOT EXISTS "mds"."institutional_manager" (
  "cik" VARCHAR(16) NOT NULL,
  "canonical_name" VARCHAR(256) NOT NULL,
  "display_name_zh" VARCHAR(128),
  "display_name_en" VARCHAR(128),
  "aliases" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "manager_type" VARCHAR(32),
  "is_curated" BOOLEAN NOT NULL DEFAULT false,
  "is_featured" BOOLEAN NOT NULL DEFAULT false,
  "featured_rank" INTEGER,
  "city" VARCHAR(128),
  "state_or_country" VARCHAR(64),
  "latest_period_end" DATE,
  "latest_filed_at" DATE,
  "latest_total_value" DOUBLE PRECISION,
  "latest_holdings_count" INTEGER,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "institutional_manager_pkey" PRIMARY KEY ("cik")
);

CREATE INDEX IF NOT EXISTS "institutional_manager_is_featured_latest_total_value_idx"
  ON "mds"."institutional_manager"("is_featured", "latest_total_value" DESC);
CREATE INDEX IF NOT EXISTS "institutional_manager_latest_total_value_idx"
  ON "mds"."institutional_manager"("latest_total_value" DESC);
CREATE INDEX IF NOT EXISTS "institutional_manager_manager_type_idx"
  ON "mds"."institutional_manager"("manager_type");
CREATE INDEX IF NOT EXISTS "institutional_manager_canonical_name_idx"
  ON "mds"."institutional_manager"("canonical_name");

-- SEC Form 13F 申报头（SUBMISSION + COVERPAGE + SUMMARYPAGE / EDGAR primary_doc.xml）
CREATE TABLE IF NOT EXISTS "mds"."institutional_filing" (
  "accession" VARCHAR(32) NOT NULL,
  "filer_cik" VARCHAR(16) NOT NULL,
  "filer_name" VARCHAR(256) NOT NULL,
  "period_end" DATE NOT NULL,
  "filed_at" DATE NOT NULL,
  "submission_type" VARCHAR(16) NOT NULL,
  "is_amendment" BOOLEAN NOT NULL DEFAULT false,
  "amendment_type" VARCHAR(24),
  "amendment_no" INTEGER,
  "is_confidential_omitted" BOOLEAN NOT NULL DEFAULT false,
  "table_entry_total" INTEGER,
  "table_value_total" DOUBLE PRECISION,
  "holdings_loaded" BOOLEAN NOT NULL DEFAULT false,
  "source" VARCHAR(32) NOT NULL DEFAULT 'sec-13f-dataset',
  "primary_doc_url" VARCHAR(512),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "institutional_filing_pkey" PRIMARY KEY ("accession")
);

CREATE INDEX IF NOT EXISTS "institutional_filing_filer_cik_period_end_filed_at_idx"
  ON "mds"."institutional_filing"("filer_cik", "period_end" DESC, "filed_at" DESC);
CREATE INDEX IF NOT EXISTS "institutional_filing_period_end_filed_at_idx"
  ON "mds"."institutional_filing"("period_end", "filed_at");
CREATE INDEX IF NOT EXISTS "institutional_filing_filed_at_idx"
  ON "mds"."institutional_filing"("filed_at" DESC);

-- 13F CUSIP 证券主字典（多 CUSIP → symbol 映射 + 未入库证券原名）
CREATE TABLE IF NOT EXISTS "mds"."sec_cusip_security" (
  "cusip" VARCHAR(16) NOT NULL,
  "symbol" VARCHAR(16),
  "name_of_issuer" VARCHAR(256) NOT NULL,
  "title_of_class" VARCHAR(128),
  "security_type" VARCHAR(24),
  "match_method" VARCHAR(24),
  "match_score" DOUBLE PRECISION,
  "filer_count" INTEGER NOT NULL DEFAULT 0,
  "last_seen_period" DATE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "sec_cusip_security_pkey" PRIMARY KEY ("cusip")
);

CREATE INDEX IF NOT EXISTS "sec_cusip_security_symbol_idx"
  ON "mds"."sec_cusip_security"("symbol");
CREATE INDEX IF NOT EXISTS "sec_cusip_security_filer_count_idx"
  ON "mds"."sec_cusip_security"("filer_count" DESC);
