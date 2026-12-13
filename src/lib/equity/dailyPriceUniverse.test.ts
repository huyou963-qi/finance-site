import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyPriceUniverse, validEquityQuote } from "./dailyPriceUniverse";

test("mandatory universe survives missing caps and budget, rotation survives ranking", () => {
  const all = Array.from({length: 3024}, (_, i) => "S" + i);
  assert.equal(dailyPriceUniverse([...all, "s0"], [], [], 1500).length, 3024);
  assert.deepEqual(dailyPriceUniverse(["SPY"], ["Z", "Y"], ["A", "B"], 2), ["SPY", "Z", "A"]);
});
test("a malformed candle cannot replace a verified daily quote", () => {
  const b = {time:1,open:1,high:2,low:1,close:2,adjClose:2,volume:0};
  assert.ok(validEquityQuote(b));
  for (const patch of [{open:3},{low:1.1},{high:1.99},{adjClose:NaN},{close:0},{volume:-1}])
    assert.ok(!validEquityQuote({...b,...patch}));
});
