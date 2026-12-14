import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { QUARTER_VALUE_FIELDS } from "./quarterlyWritePlan";
import type { SecQuarterlyFundamentals as Quarter } from "./secFundamentals";
const slot = globalThis as unknown as { prisma?: PrismaClient };
const previous = slot.prisma;
const root = { equityFundamentalSnapshot: {
  upsert: async () => { throw new Error("不能在事务外写入"); },
  deleteMany: async () => { throw new Error("不能在事务外删除旧key"); },
}, $transaction: async (_operation: (client: object) => Promise<unknown>, _options: unknown): Promise<unknown> => { throw new Error("未设置测试事务"); } };
slot.prisma = root as unknown as PrismaClient;
const store = import("./equityFundamentalsStore");
after(() => { slot.prisma = previous; });

function quarter(period: string, fiscalDate: string, revenue: number) {
  const row = { period, fiscalDate, firstReportedAt: "2025-05-01" } as Quarter;
  for (const field of QUARTER_VALUE_FIELDS) Object.assign(row, { [field]: null });
  const filed = "2026-02-15";
  return { ...row, revenue, firstReportedAt: filed,
    quarterSource: { issuer: 73309, cik: 73309, accession: period, end: fiscalDate, filed, form: "10-Q" } };
}
async function database(rows: Quarter[], failAt = 0) {
  let state = new Map(rows.map(r => [r.period, { ...r, symbol: "NUE", periodType: "Q", fiscalDate: new Date(`${r.fiscalDate}T00:00:00Z`), firstReportedAt: new Date("2025-05-01T00:00:00Z") } as Record<string, unknown>]));
  let writes = 0; let options: unknown;
  root.$transaction = async (operation: (client: object) => Promise<unknown>, supplied: unknown) => {
    options = supplied;
    const draft = new Map([...state].map(([k, v]) => [k, { ...v }]));
    const client = { equitySecurity: { findUnique: async () => ({ cik: "0000073309" }) }, equityFundamentalSnapshot: {
      findMany: async () => [...draft.values()],
      createMany: async ({ data, skipDuplicates }: { data: { period: string }[]; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true);
        const fresh = data.filter(r => !draft.has(r.period));
        for (const r of fresh) draft.set(r.period, r);
        return { count: fresh.length };
      },
      upsert: async (args: { where: { symbol_period: { period: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        if (++writes === failAt) throw new Error("模拟事务中途失败");
        const key = args.where.symbol_period.period;
        draft.set(key, draft.has(key) ? { ...draft.get(key), ...args.update } : args.create);
        return draft.get(key);
      },
      deleteMany: async (args: { where: { period: string; fiscalDate: Date } }) => {
        const old = draft.get(args.where.period);
        if (!(old?.fiscalDate instanceof Date) || old.fiscalDate.getTime() !== args.where.fiscalDate.getTime()) return { count: 0 };
        return { count: Number(draft.delete(args.where.period)) };
      },
    } };
    const result = await operation(client); state = draft; return result;
  };
  return { state: () => state, options: () => options, upsert: (await store).upsertQuarterlyFundamentals };
}

test("季度迁移通过共享writer在一个串行化事务中写入和清除旧key", async () => {
  const db = await database([quarter("2026Q1", "2026-01-04", 25)]);
  assert.equal(await db.upsert("NUE", [quarter("2025Q4", "2026-01-04", 99)], { fillMissing: true }), 1);
  assert.equal(db.state().has("2026Q1"), false);
  assert.equal(db.state().get("2025Q4")?.revenue, 25);
  assert.deepEqual(db.options(), { timeout: 30000, maxWait: 5000, isolationLevel: "Serializable" });
});

test("迁移中途失败不留下半条迁移或重复财季", async () => {
  const db = await database([quarter("2025Q2", "2025-04-05", 10), quarter("2025Q3", "2025-07-05", 20)], 2);
  await assert.rejects(db.upsert("NUE", [quarter("2025Q1", "2025-04-05", 99), quarter("2025Q2", "2025-07-05", 99)], { fillMissing: true }), /中途失败/);
  assert.deepEqual([...db.state().keys()], ["2025Q2", "2025Q3"]);
  assert.equal(db.state().get("2025Q2")?.revenue, 10);
});

test("生产自动同步不迁移或改写任何已有季度，新增季度重复写入幂等，CIK不符拒绝", async () => {
  const db = await database([quarter("2025Q2", "2025-04-05", 10)]);
  const incoming = [quarter("2025Q1", "2025-04-05", 999), quarter("2025Q3", "2025-09-30", 30)];
  const opts = { preserveExisting: true };
  assert.equal(await db.upsert("NUE", incoming, opts), 1);
  assert.equal(await db.upsert("NUE", incoming, opts), 0);
  assert.equal(db.state().get("2025Q2")?.revenue, 10);
  assert.equal(db.state().get("2025Q3")?.revenue, 30);
  assert.equal(db.state().has("2025Q1"), false);
  assert.equal(await db.upsert("NUE", [quarter("2024Q4", "2024-12-31", 20)], opts), 0);
  await assert.rejects(db.upsert("NUE", [{ ...incoming[0]!, quarterSource: undefined }], opts), /来源缺失/);
  await assert.rejects(db.upsert("NUE", [{ ...incoming[0]!, quarterSource: { ...incoming[0]!.quarterSource, issuer: 123 } }], opts), /主体不符/);
});

test("历史回放检查点不得借后来申报号再发布旧季度，真实版本只插入且不覆盖", async () => {
  const { upsertFundamentalVintages } = await import("./fundamentalVintages");
  const row = quarter("2025Q3", "2025-09-30", 30);
  const filing = { ...row, filedAt: row.quarterSource.filed, form: row.quarterSource.form,
    accession: row.quarterSource.accession, checkpoint: true };
  const inserted: string[] = [];
  root.$transaction = async fn => fn({
    equitySecurity: { findUnique: async () => ({ cik: "73309" }) },
    equityFundamentalSnapshot: { findMany: async () => [] },
    equityFundamentalVintage: {
      createMany: async ({ data, skipDuplicates }: { data: { accession: string }[]; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true);
        inserted.push(...data.map(r => r.accession));
        return { count: data.length };
      },
    },
  });
  assert.equal(await upsertFundamentalVintages("NUE", [filing, { ...filing, accession: "later" }]), 1);
  assert.deepEqual(inserted, [filing.accession]);
});
