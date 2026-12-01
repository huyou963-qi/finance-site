import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNbsAnnualEsData, parseNbsMonthlyEsData } from "./nbsDataApi";

const PCT_ID = "pct-id";
const AMT_ID = "amt-id";

test("parseNbsMonthlyEsData applies per-id bounds so percent dirty points still fail", () => {
  const payload = {
    data: [
      {
        code: "202401MM",
        values: [
          { _id: PCT_ID, value: 5000 },
          { _id: AMT_ID, value: 1200 },
        ],
      },
    ],
  };
  assert.throws(
    () =>
      parseNbsMonthlyEsData(payload, [PCT_ID, AMT_ID], {
        boundsById: {
          [PCT_ID]: { min: -100, max: 300 },
          [AMT_ID]: { min: -1e7, max: 1e7 },
        },
        context: "国家数据工业企业财务",
      }),
    /数值异常 5000/,
  );
});

test("parseNbsMonthlyEsData accepts mixed units when each id stays in its own window", () => {
  const payload = {
    data: [
      {
        code: "202401MM",
        values: [
          { _id: PCT_ID, value: 12.5 },
          { _id: AMT_ID, value: 1200 },
        ],
      },
    ],
  };
  const byId = parseNbsMonthlyEsData(payload, [PCT_ID, AMT_ID], {
    boundsById: {
      [PCT_ID]: { min: -100, max: 300 },
      [AMT_ID]: { min: -1e7, max: 1e7 },
    },
  });
  assert.equal(byId.get(PCT_ID)?.[0]?.value, 12.5);
  assert.equal(byId.get(AMT_ID)?.[0]?.value, 1200);
});

test("shared min/max still works when boundsById is omitted", () => {
  const payload = {
    data: [{ code: "202401MM", values: [{ _id: PCT_ID, value: 50 }] }],
  };
  const byId = parseNbsMonthlyEsData(payload, [PCT_ID], { min: 0, max: 100 });
  assert.equal(byId.get(PCT_ID)?.[0]?.value, 50);
  assert.throws(
    () => parseNbsMonthlyEsData(payload, [PCT_ID], { min: 0, max: 40 }),
    /数值异常 50/,
  );
});

test("parseNbsAnnualEsData maps YYYYYY to Jan 1", () => {
  const byId = parseNbsAnnualEsData(
    { data: [{ code: "2024YY", values: [{ _id: AMT_ID, value: "70650" }] }] },
    [AMT_ID],
    { min: 0, max: 1e9 },
  );
  assert.deepEqual(byId.get(AMT_ID)?.[0], {
    obsDate: new Date(Date.UTC(2024, 0, 1)),
    value: 70650,
  });
});
