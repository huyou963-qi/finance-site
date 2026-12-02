import assert from "node:assert/strict";
import test from "node:test";
import {
  NBS_RETAIL_GOODS_CODES,
  NBS_RETAIL_GOODS_LEAVES,
  retailGoodsCode,
} from "./catalog";

test("限上品类 code 稳定且覆盖汽车/家电四度量", () => {
  assert.equal(NBS_RETAIL_GOODS_LEAVES.length, 2);
  assert.equal(NBS_RETAIL_GOODS_CODES.length, 8);
  assert.equal(
    retailGoodsCode(NBS_RETAIL_GOODS_LEAVES[0]!, "yoy"),
    "nbs_cn_retail_goods_5615be12_yoy",
  );
  assert.equal(
    retailGoodsCode(NBS_RETAIL_GOODS_LEAVES[1]!, "yoy"),
    "nbs_cn_retail_goods_4bc87791_yoy",
  );
  for (const leaf of NBS_RETAIL_GOODS_LEAVES) {
    assert.equal(leaf.cid.slice(0, 8).length, 8);
    assert.ok(leaf.ids.cur && leaf.ids.cum && leaf.ids.yoy && leaf.ids.cyoy);
  }
});
