import type { Prisma } from "@prisma/client";

export type ObservationPoint = {
  obsDate: Date;
  value: number;
};

export type TreasurySnapshot = {
  dataset: string; recordKey: string; asOfDate: Date; contentHash: string;
  payload: Prisma.InputJsonValue; sourceUrl: string;
};
export type TreasurySnapshotBatch = {
  snapshots: TreasurySnapshot[];
  sourceLatestObsDate: Date | null;
  nativeRows: number;
};

export type FetchIncrementalResult = {
  /** 原始财政明细，单独保存；不把期限桶/拍卖月度合计作为宏观事实写库。 */
  treasurySnapshots?: TreasurySnapshot[];
  /** Pull and persist each bounded window before fetching the next one. */
  treasurySnapshotBatches?: AsyncIterable<TreasurySnapshotBatch>;
  /** Source publication time, read BEFORE observations; never the fetch time. */
  sourcePublishedAt?: Date | null;
  sourcePublications?: { releaseId: number; publishedAt: string }[];
  /** Official dataset identity and revision/estimate flags, preserved in fetch logs. */
  sourceMetadata?: Prisma.InputJsonObject;
  points: ObservationPoint[];
  /** Ignore only Float round-trip noise when detecting revisions for this source. */
  relativeValueTolerance?: number;
  sourceLatestObsDate: Date | null;
  skippedInvalid: number;
};

export type SubscriptionRunResult = {
  status: "success" | "partial" | "failed" | "skipped";
  /** 实际写库行数（新增 + 修订），不含无变化的空转覆盖 */
  rowsUpserted: number;
  rowsSkipped: number;
  error?: string;
  sourceLagDays?: number | null;
  /** 新增行数 */
  inserted?: number;
  /** 修订（值变化）行数 */
  changed?: number;
  /** 本次拉取窗口内最新观测日期（写入或已存在），YYYY-MM-DD */
  latestObsDate?: string | null;
  /** latestObsDate 对应值 */
  latestValue?: number | null;
};
