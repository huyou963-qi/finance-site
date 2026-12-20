import assert from "node:assert/strict";
import test from "node:test";
import { CME_ENERGY_CURVE_SERIES, findCmeEnergyCurveSeriesByCode } from "./catalog";
import { parseCmeFinalTradeDates, parseCmeSettlementRank } from "./parseSettlements";

const WTI_M1 = findCmeEnergyCurveSeriesByCode("nymex_wti_cme_m1")!;
const WTI_M4 = findCmeEnergyCurveSeriesByCode("nymex_wti_cme_m4")!;
const BRENT_M1 = findCmeEnergyCurveSeriesByCode("nymex_brent_cme_m1")!;
const BRENT_M4 = findCmeEnergyCurveSeriesByCode("nymex_brent_cme_m4")!;

const SAMPLE_WTI_PAYLOAD = {
  tradeDate: "12/18/2026",
  empty: false,
  settlements: [
    { month: "JAN 27", settle: "81.25", volume: "56,622" },
    { month: "FEB 27", settle: "80.69", volume: "178,867" },
    { month: "MAR 27", settle: "79.91", volume: "89,825" },
    { month: "APR 27", settle: "78.94", volume: "32,828" },
    { month: "MAY 27", settle: "77.86", volume: "22,652" },
    { month: "Total", settle: "-", volume: "500,000" },
  ],
};

test("CME catalog defines all 4 WTI/Brent M1 & M4 series cleanly", () => {
  assert.equal(CME_ENERGY_CURVE_SERIES.length, 4);
  assert.equal(WTI_M1.productId, 425);
  assert.equal(WTI_M4.contractRank, 4);
  assert.equal(BRENT_M1.productId, 424);
  assert.equal(BRENT_M4.contractRank, 4);
});

test("parseCmeFinalTradeDates filters out Preliminary and sorts ascending", () => {
  const dates = parseCmeFinalTradeDates([
    ["12/19/2026", "Preliminary"],
    ["12/18/2026", "Final"],
    ["12/16/2026", "Final"],
    ["12/17/2026", "Final"],
  ]);
  assert.deepEqual(
    dates.map((d) => d.obsDate.toISOString().slice(0, 10)),
    ["2026-12-16", "2026-12-17", "2026-12-18"],
  );
});

test("parseCmeSettlementRank extracts exact M1 and M4 Final Settlements", () => {
  const m1 = parseCmeSettlementRank(SAMPLE_WTI_PAYLOAD, WTI_M1, "12/18/2026");
  const m4 = parseCmeSettlementRank(SAMPLE_WTI_PAYLOAD, WTI_M4, "12/18/2026");
  assert.equal(m1.obsDate.toISOString().slice(0, 10), "2026-12-18");
  assert.equal(m1.value, 81.25);
  assert.equal(m1.contractMonth, "JAN 27");
  assert.equal(m4.value, 78.94);
  assert.equal(m4.contractMonth, "APR 27");
});

test("parseCmeSettlementRank fails loudly on empty, mismatched date, bad settle, or missing rank", () => {
  assert.throws(
    () => parseCmeSettlementRank({ tradeDate: "12/18/2026", empty: true, settlements: [] }, WTI_M1),
    /empty=true/,
  );
  assert.throws(
    () => parseCmeSettlementRank(SAMPLE_WTI_PAYLOAD, WTI_M1, "12/17/2026"),
    /不一致/,
  );
  assert.throws(
    () =>
      parseCmeSettlementRank(
        {
          tradeDate: "12/18/2026",
          empty: false,
          settlements: [{ month: "JAN 27", settle: "-" }],
        },
        WTI_M1,
      ),
    /结算价无效/,
  );
  assert.throws(
    () =>
      parseCmeSettlementRank(
        {
          tradeDate: "12/18/2026",
          empty: false,
          settlements: [
            { month: "JAN 27", settle: "81.25" },
            { month: "FEB 27", settle: "80.69" },
          ],
        },
        WTI_M4,
      ),
    /不足以提取/,
  );
});
