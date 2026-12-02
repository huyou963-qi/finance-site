import assert from "node:assert/strict";
import test from "node:test";
import { parseNbsPopulationResponse } from "./parseResponse";

test("人口 esData 解析年度值并拒绝越界", () => {
  const payload = {
    data: [
      {
        code: "2025YY",
        values: [
          { _id: "total", value: "140489" },
          { _id: "birth", value: "5.63" },
          { _id: "empty", value: "" },
        ],
      },
      { code: "202604SS", values: [{ _id: "total", value: "1" }] },
    ],
  };
  const result = parseNbsPopulationResponse(payload, [
    { indicatorId: "total", minValue: 0, maxValue: 200_000 },
    { indicatorId: "birth", minValue: 0, maxValue: 80 },
    { indicatorId: "empty", minValue: 0, maxValue: 80 },
  ]);
  assert.deepEqual(result.get("total")?.[0], {
    obsDate: new Date(Date.UTC(2025, 0, 1)),
    value: 140489,
  });
  assert.deepEqual(result.get("birth")?.[0], {
    obsDate: new Date(Date.UTC(2025, 0, 1)),
    value: 5.63,
  });
  assert.equal(result.get("empty")?.length, 0);
  assert.throws(() =>
    parseNbsPopulationResponse(
      { data: [{ code: "2025YY", values: [{ _id: "total", value: "999999" }] }] },
      [{ indicatorId: "total", minValue: 0, maxValue: 200_000 }],
    ),
  );
});
