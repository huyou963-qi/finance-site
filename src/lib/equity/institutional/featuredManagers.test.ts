import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CURATED_MANAGERS, CURATED_MANAGER_BY_CIK } from "./featuredManagers";

describe("CURATED_MANAGERS 完整性约束", () => {
  it("所有 CIK 均为 10 位数字且无重复", () => {
    const seen = new Set<string>();
    for (const m of CURATED_MANAGERS) {
      assert.match(m.cik, /^\d{10}$/, `非法 CIK: ${m.cik}`);
      assert.ok(!seen.has(m.cik), `重复 CIK: ${m.cik}`);
      seen.add(m.cik);
      assert.ok(m.displayNameZh.trim().length > 0);
      assert.ok(m.displayNameEn.trim().length > 0);
    }
    assert.ok(CURATED_MANAGERS.length >= 60);
  });

  it("所有 relatedCiks 均指向表内已登记主体且双向对称", () => {
    for (const m of CURATED_MANAGERS) {
      for (const rel of m.relatedCiks ?? []) {
        const target = CURATED_MANAGER_BY_CIK.get(rel);
        assert.ok(target, `${m.cik} 的 relatedCik ${rel} 不在表内`);
        assert.ok(
          target.relatedCiks?.includes(m.cik),
          `${m.cik} ↔ ${rel} 关联关系不对称`,
        );
        assert.equal(target.groupKey, m.groupKey, `${m.cik} 与 ${rel} groupKey 不一致`);
      }
    }
  });
});
