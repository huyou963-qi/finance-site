import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import type { MacroChartPrefs } from "./macroChartPrefs";

const prisma = {
  instrument: { findMany() {} },
  userMacroChartPrefs: { findUnique() {}, upsert() {} },
  $transaction() {},
};
(globalThis as unknown as { prisma: PrismaClient }).prisma = prisma as unknown as PrismaClient;

const storeModule = import("./macroTemplateStore");
const prefsModule = import("./macroChartPrefs");
const displayModule = import("./buildMacroDisplayPayload");
const partitionModule = import("@/lib/macroPartition");
const chartOptionModule = import("@/lib/macroChartOption");
const catalogModule = import("./macroCatalog");

type MockInstrumentRow = {
  id: string;
  code: string;
  fredSeriesId: string | null;
};

const HOUSING_INSTRUMENTS: MockInstrumentRow[] = [
  { id: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", code: "sched_fred_MORTGAGE30US", fredSeriesId: "MORTGAGE30US" },
  { id: "16a8d714-3d0e-426c-a7c6-0287ae6cc7e6", code: "sched_fred_DGS10", fredSeriesId: "DGS10" },
  { id: "13ecf1d6-830f-4fd1-b9be-c75b98c34e0c", code: "sched_fred_EFFR", fredSeriesId: "EFFR" },
  { id: "be9d7f04-4f4c-4377-a0ee-f61a33fe3d86", code: "sched_fred_WALCL", fredSeriesId: "WALCL" },
  { id: "10eaadc6-a73f-4564-b47f-29c14e92e0df", code: "nahb_us_hmi_sa", fredSeriesId: null },
  { id: "82074d0c-ef01-4220-a155-4806c7f6239e", code: "nahb_us_hmi_traffic_sa", fredSeriesId: null },
  { id: "1e662584-f7b9-4229-8c65-0ad0e1238a87", code: "sched_fred_HOUST1F", fredSeriesId: "HOUST1F" },
  { id: "6fcbee23-7059-4b94-a38c-3d51ba10ddc1", code: "sched_fred_PERMIT", fredSeriesId: "PERMIT" },
  { id: "156b85ec-d2a0-43ac-ada2-f42695d2f21b", code: "sched_fred_EXHOSLUSM495S", fredSeriesId: "EXHOSLUSM495S" },
  { id: "958dfa08-30ed-462b-a6c2-94ac3d2d9147", code: "sched_fred_HSN1F", fredSeriesId: "HSN1F" },
  { id: "0bcdc19f-ab6c-4790-8099-3378e49f4695", code: "sched_fred_MSACSR", fredSeriesId: "MSACSR" },
  { id: "45c62b68-2523-4d45-a0e1-d1665c891a71", code: "sched_fred_CSUSHPINSA", fredSeriesId: "CSUSHPINSA" },
  { id: "b2f8b1f6-3b48-4b56-af30-dd22385eae5a", code: "sched_fred_CUSR0000SEHC", fredSeriesId: "CUSR0000SEHC" },
  { id: "4e4fedee-613f-49d8-8e6c-197376496b9d", code: "fhfa_nmdb_us_effective_mortgage_rate_upb", fredSeriesId: null },
  { id: "17ded0fd-fd45-48b6-8004-39fa0aa1067f", code: "fhfa_nmdb_us_mortgage_share_lt_3", fredSeriesId: null },
  { id: "e99552f7-0d47-4f79-9b4d-1acc746d9db4", code: "fhfa_nmdb_us_mortgage_share_3_4", fredSeriesId: null },
  { id: "8b92e870-4e8a-46a7-9028-04cde8f97623", code: "fhfa_nmdb_us_mortgage_share_4_5", fredSeriesId: null },
  { id: "a9eac839-f512-44c8-98f0-c05d4a99ff0d", code: "fhfa_nmdb_us_mortgage_share_ge_6", fredSeriesId: null },
  { id: "e79053ab-6c6c-446f-be61-42f90278daa4", code: "debtcap_us_leverage_household", fredSeriesId: null },
  { id: "43b8e9d0-83bd-45ab-a9e5-9e8e0a149b6e", code: "debtcap_us_leverage_government", fredSeriesId: null },
  { id: "30f4d091-e8b8-4aa1-8f77-4619f3543f42", code: "sched_fred_TDSP", fredSeriesId: "TDSP" },
  { id: "401d27a1-83c4-470a-8266-81af1cdddc88", code: "sched_fred_PSAVERT", fredSeriesId: "PSAVERT" },
  { id: "004a197e-ee8a-417e-b2ee-6fe4089af650", code: "sched_fred_DRSFRMACBS", fredSeriesId: "DRSFRMACBS" },
  { id: "decee7a4-2701-4b6e-8ef7-9b46e8292bdf", code: "sched_fred_DRCCLACBS", fredSeriesId: "DRCCLACBS" },
];

function mockStore(t: TestContext, initialPrefsByUser: Record<string, unknown> = {}) {
  const store = new Map<string, { prefs: unknown; updatedAt: Date }>();
  for (const [uid, prefs] of Object.entries(initialPrefsByUser)) {
    store.set(uid, { prefs, updatedAt: new Date("2026-12-13T10:00:00.000Z") });
  }
  let upsertCount = 0;

  t.mock.method(prisma.instrument, "findMany", async ({ where }: { where: { OR?: Array<Record<string, { in: string[] }>> } }) => {
    const clauses = where.OR ?? [];
    return HOUSING_INSTRUMENTS.filter((row) =>
      clauses.some((clause) => {
        if (clause.id?.in) return clause.id.in.includes(row.id);
        if (clause.fredSeriesId?.in) return row.fredSeriesId !== null && clause.fredSeriesId.in.includes(row.fredSeriesId);
        if (clause.code?.in) return clause.code.in.includes(row.code);
        return false;
      }),
    );
  });

  const tx = {
    $queryRaw: async () => [{ id: "locked" }],
    userMacroChartPrefs: {
      findUnique: async ({ where }: { where: { userId: string } }) => store.get(where.userId) ?? null,
      upsert: async ({ where, create, update }: { where: { userId: string }; create: { prefs: unknown }; update: { prefs: unknown } }) => {
        upsertCount += 1;
        const next = { prefs: store.has(where.userId) ? update.prefs : create.prefs, updatedAt: new Date("2026-12-13T12:00:00.000Z") };
        store.set(where.userId, next);
        return next;
      },
    },
  };
  t.mock.method(prisma, "$transaction", async (work: (client: typeof tx) => unknown) => work(tx));

  return {
    getPrefs: (userId: string) => store.get(userId)?.prefs as MacroChartPrefs | undefined,
    getUpsertCount: () => upsertCount,
  };
}

async function buildUsHousingSixChartInput() {
  const { saveMacroTemplateInputSchema } = await storeModule;
  return saveMacroTemplateInputSchema.parse({
    name: "美国房地产全周期监控模板（v4.0）",
    description: "利率、建筑商信心、销量库存、房价锁房利差、FHFA 分布与居民信用全周期监控",
    charts: [
      {
        title: "利率之锚与美联储政策",
        series: [
          { indicatorId: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", axis: "left", color: "#5470C6" },
          { indicatorId: "16a8d714-3d0e-426c-a7c6-0287ae6cc7e6", axis: "left" },
          { indicatorId: "13ecf1d6-830f-4fd1-b9be-c75b98c34e0c", axis: "left" },
          { indicatorId: "be9d7f04-4f4c-4377-a0ee-f61a33fe3d86", axis: "right", chartType: "area" },
        ],
      },
      {
        title: "建筑商信心与开工领先链",
        series: [
          { indicatorId: "10eaadc6-a73f-4564-b47f-29c14e92e0df", axis: "left" },
          { indicatorId: "82074d0c-ef01-4220-a155-4806c7f6239e", axis: "left" },
          { indicatorId: "1e662584-f7b9-4229-8c65-0ad0e1238a87", axis: "right" },
          { indicatorId: "6fcbee23-7059-4b94-a38c-3d51ba10ddc1", axis: "right" },
        ],
      },
      {
        title: "成屋新屋销量与去化库存",
        series: [
          { indicatorId: "156b85ec-d2a0-43ac-ada2-f42695d2f21b", axis: "left" },
          { indicatorId: "958dfa08-30ed-462b-a6c2-94ac3d2d9147", axis: "left" },
          { indicatorId: "0bcdc19f-ab6c-4790-8099-3378e49f4695", axis: "right", chartType: "bar" },
        ],
      },
      {
        title: "房价、租金通胀与锁房利差",
        series: [
          { indicatorId: "45c62b68-2523-4d45-a0e1-d1665c891a71", axis: "left", transform: { op: "yoy" } },
          { indicatorId: "b2f8b1f6-3b48-4b56-af30-dd22385eae5a", axis: "left", transform: { op: "yoy" } },
          { indicatorId: "4e4fedee-613f-49d8-8e6c-197376496b9d", axis: "right" },
          { indicatorId: "1c1c7faf-6224-4ccb-858b-02a08ebbd688", axis: "right" },
        ],
      },
      {
        title: "FHFA 存量房贷锁房墙分布",
        series: [
          { indicatorId: "17ded0fd-fd45-48b6-8004-39fa0aa1067f", axis: "left", chartType: "stackArea" },
          { indicatorId: "e99552f7-0d47-4f79-9b4d-1acc746d9db4", axis: "left", chartType: "stackArea" },
          { indicatorId: "8b92e870-4e8a-46a7-9028-04cde8f97623", axis: "left", chartType: "stackArea" },
          { indicatorId: "a9eac839-f512-44c8-98f0-c05d4a99ff0d", axis: "left", chartType: "stackArea" },
        ],
      },
      {
        title: "居民杠杆、储蓄与信用底线",
        series: [
          { indicatorId: "e79053ab-6c6c-446f-be61-42f90278daa4", axis: "left" },
          { indicatorId: "43b8e9d0-83bd-45ab-a9e5-9e8e0a149b6e", axis: "left" },
          { indicatorId: "30f4d091-e8b8-4aa1-8f77-4619f3543f42", axis: "right" },
          { indicatorId: "401d27a1-83c4-470a-8266-81af1cdddc88", axis: "right" },
          { indicatorId: "004a197e-ee8a-417e-b2ee-6fe4089af650", axis: "right" },
          { indicatorId: "decee7a4-2701-4b6e-8ef7-9b46e8292bdf", axis: "right" },
        ],
      },
    ],
  });
}

test("rejects invalid indicatorIds and lists every missing ID", async (t) => {
  const { saveMacroTemplateForUser, saveMacroTemplateInputSchema } = await storeModule;
  const { getUpsertCount } = mockStore(t);
  const input = saveMacroTemplateInputSchema.parse({
    name: "无效指标测试",
    charts: [
      {
        title: "图 1",
        series: [
          { indicatorId: "1c1c7faf-6224-4ccb-858b-02a08ebbd688" },
          { indicatorId: "00000000-0000-4000-8000-000000000099" },
          { indicatorId: "fred:NON_EXISTENT_SERIES" },
        ],
      },
    ],
  });

  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", input),
    (err: { code?: string; message?: string }) => {
      assert.equal(err.code, "INVALID_INPUT");
      assert.match(err.message ?? "", /00000000-0000-4000-8000-000000000099/);
      assert.match(err.message ?? "", /fred:NON_EXISTENT_SERIES/);
      return true;
    },
  );
  assert.equal(getUpsertCount(), 0);
});

test("creates 6-chart housing template with repeated indicator, preserves workspace prefs, is idempotent on identical retry, and rejects conflicts", async (t) => {
  const { saveMacroTemplateForUser } = await storeModule;
  const { getPrefs, getUpsertCount } = mockStore(t, {
    "user-1": {
      version: 2,
      layoutMode: 2,
      selectedKeys: ["fred:DGS10"],
      slotAssignment: { "fred:DGS10": 0 },
      seriesVisualMap: {},
      displayConfig: {},
      seriesCalcConfigMap: {},
      derivedCalcs: [],
      activeTemplateId: "existing-tpl",
      templates: [
        {
          id: "existing-tpl",
          name: "既有模板",
          selectedKeys: ["fred:DGS10"],
          layoutMode: 1,
          slotAssignment: { "fred:DGS10": 0 },
          seriesVisualMap: {},
          createdAtIso: "2026-12-01T00:00:00.000Z",
        },
      ],
      templateFolders: [{ id: "folder-user-owned", name: "美国宏观", scope: "user" }],
    },
  });

  const input = await buildUsHousingSixChartInput();
  const created = await saveMacroTemplateForUser("user-1", { ...input, folderId: "folder-user-owned" });
  assert.equal(created.created, true);
  assert.equal(created.template.layoutMode, 6);
  assert.equal(created.template.selectedKeys.length, 25);
  assert.equal(created.template.folderId, "folder-user-owned");
  assert.equal(created.template.slotAssignment["fred:MORTGAGE30US"], 0);
  assert.equal(created.template.seriesVisualMap["fred:MORTGAGE30US"]?.axis, "left");
  assert.equal(created.template.seriesVisualMap["fred:MORTGAGE30US"]?.color, "#5470c6");
  assert.equal(created.template.slotAssignment["fred:MORTGAGE30US::level"], 3);
  assert.equal(created.template.seriesVisualMap["fred:MORTGAGE30US::level"]?.axis, "right");
  assert.equal(created.template.seriesCalcConfigMap?.["fred:CSUSHPINSA"]?.op, "yoy");
  assert.equal(created.template.displayConfig?.slotTitles?.[0], "利率之锚与美联储政策");
  assert.equal(created.template.displayConfig?.slotTitles?.[5], "居民杠杆、储蓄与信用底线");
  assert.equal(getUpsertCount(), 1);

  // Existing workspace state and templates must remain intact
  const prefs = getPrefs("user-1");
  assert.equal(prefs?.activeTemplateId, "existing-tpl");
  assert.deepEqual(prefs?.selectedKeys, ["fred:DGS10"]);
  assert.equal(prefs?.templates?.length, 2);

  // Identical retry (even with lowercase color and explicit defaults) returns idempotently without writing
  const retryInput = await buildUsHousingSixChartInput();
  retryInput.charts[0]!.series[0]!.color = "#5470c6";
  retryInput.charts[0]!.series[0]!.chartType = "line";
  const retried = await saveMacroTemplateForUser("user-1", { ...retryInput, folderId: "folder-user-owned" });
  assert.equal(retried.created, false);
  assert.equal(retried.template.id, created.template.id);
  assert.equal(getUpsertCount(), 1);

  // Same name with changed content (e.g., flipped axis on one series) is rejected with TEMPLATE_NAME_EXISTS
  const conflictInput = await buildUsHousingSixChartInput();
  conflictInput.charts[0]!.series[3]!.axis = "left";
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", { ...conflictInput, folderId: "folder-user-owned" }),
    (err: { code?: string }) => err.code === "TEMPLATE_NAME_EXISTS",
  );
  assert.equal(getUpsertCount(), 1);
});

test("rejects foreign or unknown folderId and supports folderName reuse/creation without leaking folders on conflict", async (t) => {
  const { saveMacroTemplateForUser, saveMacroTemplateInputSchema } = await storeModule;
  const { getPrefs, getUpsertCount } = mockStore(t, {
    "user-1": {
      version: 2,
      layoutMode: 1,
      selectedKeys: [],
      slotAssignment: {},
      seriesVisualMap: {},
      displayConfig: {},
      seriesCalcConfigMap: {},
      derivedCalcs: [],
      templates: [],
      templateFolders: [{ id: "folder-user-1", name: "我的研究", scope: "user" }],
    },
    "user-2": {
      version: 2,
      layoutMode: 1,
      selectedKeys: [],
      slotAssignment: {},
      seriesVisualMap: {},
      displayConfig: {},
      seriesCalcConfigMap: {},
      derivedCalcs: [],
      templates: [],
      templateFolders: [{ id: "folder-user-2", name: "他人文件夹", scope: "user" }],
    },
  });

  const base = saveMacroTemplateInputSchema.parse({
    name: "文件夹校验模板",
    charts: [{ title: "图 1", series: [{ indicatorId: "fred:DGS10" }] }],
  });

  // Other user's folderId must be rejected
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", { ...base, folderId: "folder-user-2" }),
    (err: { code?: string }) => err.code === "FOLDER_NOT_FOUND",
  );
  // Builtin folderId must also be rejected
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", { ...base, folderId: "folder-builtin-us-housing" }),
    (err: { code?: string }) => err.code === "FOLDER_NOT_FOUND",
  );
  // Passing both folderId and folderName is rejected
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", { ...base, folderId: "folder-user-1", folderName: "我的研究" }),
    (err: { code?: string }) => err.code === "INVALID_INPUT",
  );

  // folderName creates a new folder on first save and reuses it on idempotent retry
  const first = await saveMacroTemplateForUser("user-1", { ...base, folderName: "地产周期" });
  assert.equal(first.created, true);
  assert.ok(first.template.folderId);
  assert.equal(getPrefs("user-1")?.templateFolders?.length, 2);

  const retry = await saveMacroTemplateForUser("user-1", { ...base, folderName: "地产周期" });
  assert.equal(retry.created, false);
  assert.equal(retry.template.folderId, first.template.folderId);
  assert.equal(getUpsertCount(), 1);

  // Conflicting template with a brand-new folderName must NOT persist an orphan folder
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", { ...base, folderName: "不应创建的孤儿文件夹" }),
    (err: { code?: string }) => err.code === "TEMPLATE_NAME_EXISTS",
  );
  assert.equal(getPrefs("user-1")?.templateFolders?.length, 2);
});

test("enforces chart limit, total series limit, and max user templates limit", async (t) => {
  const { MAX_MACRO_TEMPLATE_CHARTS, MAX_MACRO_TEMPLATE_SERIES, saveMacroTemplateForUser, saveMacroTemplateInputSchema } = await storeModule;
  const { MAX_USER_MACRO_TEMPLATES } = await prefsModule;
  // Chart count > 6 rejected at schema parse
  const tooManyCharts = saveMacroTemplateInputSchema.safeParse({
    name: "超图数模板",
    charts: Array.from({ length: MAX_MACRO_TEMPLATE_CHARTS + 1 }, (_, i) => ({
      title: `图 ${i + 1}`,
      series: [{ indicatorId: "fred:DGS10" }],
    })),
  });
  assert.equal(tooManyCharts.success, false);
  if (!tooManyCharts.success) {
    assert.match(tooManyCharts.error.issues[0]?.message ?? "", /最多支持 6 个图表分组/);
  }

  // Total series across charts > 30 rejected
  const { getUpsertCount } = mockStore(t, {
    "user-full": {
      version: 2,
      layoutMode: 1,
      selectedKeys: [],
      slotAssignment: {},
      seriesVisualMap: {},
      displayConfig: {},
      seriesCalcConfigMap: {},
      derivedCalcs: [],
      templates: Array.from({ length: MAX_USER_MACRO_TEMPLATES }, (_, i) => ({
        id: `tpl-${i}`,
        name: `模板 ${i}`,
        selectedKeys: ["fred:DGS10"],
        layoutMode: 1,
        slotAssignment: { "fred:DGS10": 0 },
        seriesVisualMap: {},
        createdAtIso: "2026-12-01T00:00:00.000Z",
      })),
      templateFolders: [],
    },
  });

  const tooManySeries = saveMacroTemplateInputSchema.parse({
    name: "超指标数模板",
    charts: [
      { title: "图 1", series: Array.from({ length: 16 }, () => ({ indicatorId: "fred:DGS10" })) },
      { title: "图 2", series: Array.from({ length: 15 }, () => ({ indicatorId: "fred:EFFR" })) },
    ],
  });
  assert.equal(tooManySeries.charts[0]!.series.length + tooManySeries.charts[1]!.series.length, MAX_MACRO_TEMPLATE_SERIES + 1);
  await assert.rejects(
    () => saveMacroTemplateForUser("user-full", tooManySeries),
    (err: { code?: string; message?: string }) => {
      assert.equal(err.code, "INVALID_INPUT");
      assert.match(err.message ?? "", /最多包含 30 条指标序列/);
      return true;
    },
  );

  // User already at 30 templates rejected with TEMPLATE_LIMIT
  const validNew = saveMacroTemplateInputSchema.parse({
    name: "第 31 个模板",
    charts: [{ title: "图 1", series: [{ indicatorId: "fred:DGS10" }] }],
  });
  await assert.rejects(
    () => saveMacroTemplateForUser("user-full", validNew),
    (err: { code?: string }) => err.code === "TEMPLATE_LIMIT",
  );
  assert.equal(getUpsertCount(), 0);
});

test("supports derivedSeries cross-indicator calculations and validates chartIndex bounds", async (t) => {
  const { saveMacroTemplateForUser, saveMacroTemplateInputSchema } = await storeModule;
  mockStore(t);

  const outOfBounds = saveMacroTemplateInputSchema.parse({
    name: "越界派生模板",
    charts: [{ title: "图 1", series: [{ indicatorId: "fred:DGS10" }] }],
    derivedSeries: [
      {
        name: "30Y-10Y 利差",
        op: "spread",
        leftIndicatorId: "fred:MORTGAGE30US",
        rightIndicatorId: "fred:DGS10",
        chartIndex: 1,
      },
    ],
  });
  await assert.rejects(
    () => saveMacroTemplateForUser("user-1", outOfBounds),
    (err: { code?: string }) => err.code === "INVALID_INPUT",
  );

  const valid = saveMacroTemplateInputSchema.parse({
    name: "锁房利差派生模板",
    charts: [
      {
        title: "30Y 房贷与 10Y 美债利差",
        series: [{ indicatorId: "fred:MORTGAGE30US", axis: "left" }],
      },
    ],
    derivedSeries: [
      {
        id: "mortgage_10y_spread",
        name: "30Y房贷-10Y美债利差",
        op: "spread",
        leftIndicatorId: "fred:MORTGAGE30US",
        rightIndicatorId: "fred:DGS10",
        chartIndex: 0,
        axis: "right",
        chartType: "area",
        color: "#EE6666",
      },
    ],
  });

  const saved = await saveMacroTemplateForUser("user-1", valid);
  assert.equal(saved.created, true);
  // Hidden derived input fred:DGS10 is automatically added with slotAssignment=null so /macro fetches it
  assert.deepEqual(saved.template.selectedKeys, ["fred:MORTGAGE30US", "fred:DGS10"]);
  assert.equal(saved.template.slotAssignment["fred:DGS10"], null);
  assert.equal(saved.template.slotAssignment["calc:mortgage_10y_spread"], 0);
  assert.equal(saved.template.seriesVisualMap["calc:mortgage_10y_spread"]?.axis, "right");
  assert.equal(saved.template.seriesVisualMap["calc:mortgage_10y_spread"]?.color, "#ee6666");
  assert.equal(saved.template.derivedCalcs?.[0]?.op, "spread");
});

test("6-chart US housing template renders cleanly through /macro display payload, partition, dual-axis ECharts options, and web re-save", async (t) => {
  const { saveMacroTemplateForUser } = await storeModule;
  const { sanitizeMacroChartPrefs } = await prefsModule;
  const { buildMacroDisplayPayload } = await displayModule;
  const { partitionMacroSeries } = await partitionModule;
  const { macroPayloadToChartOption, DEFAULT_MACRO_CHART_DISPLAY_CONFIG } = await chartOptionModule;
  const { resolveMacroSeriesLabel } = await catalogModule;
  const { getPrefs } = mockStore(t);

  const input = await buildUsHousingSixChartInput();
  const saved = await saveMacroTemplateForUser("user-housing", input);
  assert.equal(saved.created, true);

  // 1. Reload through /macro sanitizer (same path as GET /api/tools/macro-chart-prefs)
  const reloadedPrefs = sanitizeMacroChartPrefs(getPrefs("user-housing"));
  assert.ok(reloadedPrefs);
  const tpl = reloadedPrefs.templates?.find((item) => item.id === saved.template.id);
  assert.ok(tpl);
  assert.equal(tpl.layoutMode, 6);
  assert.equal(tpl.selectedKeys.length, 25);

  // 2. Simulate /api/data/macro raw payload (base series keys, including repeated MORTGAGE30US cloned via ::level)
  const categories = ["2024-01", "2024-07", "2025-01", "2025-07", "2026-01"];
  const baseKeys = [...new Set(tpl.selectedKeys.map((k) => k.split("::")[0]!))];
  const rawPayload = {
    source: "unified" as const,
    title: "US Housing Test",
    categories,
    series: baseKeys.map((key, idx) => ({
      key,
      name: resolveMacroSeriesLabel(key),
      data: categories.map((_, i) => 10 + idx + i * 1.5),
    })),
  };

  const displayPayload = buildMacroDisplayPayload({
    rawPayload,
    selectedKeys: tpl.selectedKeys,
    seriesCalcConfigMap: tpl.seriesCalcConfigMap ?? {},
    derivedCalcs: tpl.derivedCalcs ?? [],
    catalogLabelByKey: new Map(),
    mdsUnitByKey: new Map([
      ["fred:MORTGAGE30US", "%"],
      ["mds:nahb_us_hmi_sa", "Index"],
    ]),
    orderedDisplayKeys: tpl.selectedKeys,
    resolveSeriesLabel: (key) => resolveMacroSeriesLabel(key),
    effectiveSeriesVisualMap: tpl.seriesVisualMap,
  });
  assert.ok(displayPayload);
  assert.equal(displayPayload.series.length, 25);

  // 3. Partition into 6 charts and verify ECharts options (including dual Y-axis and series counts)
  const buckets = partitionMacroSeries(
    displayPayload,
    tpl.layoutMode,
    tpl.slotAssignment,
    tpl.displayConfig?.slotSeriesOrder,
  );
  const expectedCounts = [4, 4, 3, 4, 4, 6];
  const expectedDualAxis = [true, true, true, true, false, true];
  for (let slot = 0; slot < 6; slot += 1) {
    assert.equal(buckets[slot]?.length, expectedCounts[slot], `slot ${slot} series count`);
    const option = macroPayloadToChartOption(
      { categories: displayPayload.categories, series: buckets[slot]!, title: tpl.displayConfig?.slotTitles?.[slot] },
      {
        seriesVisualMap: tpl.seriesVisualMap,
        displayConfig: { ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG, ...(tpl.displayConfig ?? {}) },
        slotIndex: slot,
      },
    ) as { series?: Array<{ yAxisIndex?: number }>; yAxis?: unknown[] };
    assert.equal(option.series?.length, expectedCounts[slot], `slot ${slot} ECharts series count`);
    const hasRightAxisSeries = option.series?.some((s) => s.yAxisIndex === 1) ?? false;
    assert.equal(hasRightAxisSeries, expectedDualAxis[slot], `slot ${slot} dual-axis presence`);
  }

  // 4. Verify web-side edit & re-save stays lossless through sanitizeMacroChartPrefs
  const editedPrefs = sanitizeMacroChartPrefs({
    ...reloadedPrefs,
    templates: reloadedPrefs.templates?.map((item) =>
      item.id === tpl.id
        ? {
            ...item,
            description: "网页二次编辑说明",
            displayConfig: {
              ...DEFAULT_MACRO_CHART_DISPLAY_CONFIG,
              ...(item.displayConfig ?? {}),
              slotTitles: { ...(item.displayConfig?.slotTitles ?? {}), 0: "利率与联储资产（已编辑）" },
            },
          }
        : item,
    ),
  });
  const editedTpl = editedPrefs?.templates?.find((item) => item.id === tpl.id);
  assert.equal(editedTpl?.description, "网页二次编辑说明");
  assert.equal(editedTpl?.displayConfig?.slotTitles?.[0], "利率与联储资产（已编辑）");
  assert.equal(editedTpl?.selectedKeys.length, 25);
});
