import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HARDCODED_BUILTIN_TEMPLATE_LIST } from "@/lib/data/hardcodedBuiltinTemplates";

describe("hardcodedBuiltinTemplates invariants", () => {
  it("ids are unique and every template declares layoutMode", () => {
    const ids = HARDCODED_BUILTIN_TEMPLATE_LIST.map((tpl) => tpl.id);
    assert.equal(new Set(ids).size, ids.length, `duplicate builtin ids: ${ids.join(",")}`);
    for (const tpl of HARDCODED_BUILTIN_TEMPLATE_LIST) {
      assert.ok(
        [1, 2, 3, 4, 5, 6].includes(tpl.layoutMode),
        `${tpl.id} missing valid layoutMode`,
      );
    }
  });

  it("non-empty selectedKeys appear in slotAssignment (null slot allowed)", () => {
    for (const tpl of HARDCODED_BUILTIN_TEMPLATE_LIST) {
      if (tpl.selectedKeys.length === 0) continue;
      for (const key of tpl.selectedKeys) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(tpl.slotAssignment, key),
          `${tpl.id} selected key ${key} missing from slotAssignment`,
        );
      }
    }
  });

  it("allows empty selectedKeys for overview-like templates that fill slots later", () => {
    const empty = HARDCODED_BUILTIN_TEMPLATE_LIST.filter((tpl) => tpl.selectedKeys.length === 0);
    assert.ok(empty.length >= 1, "expected at least one empty-selectedKeys builtin");
    for (const tpl of empty) {
      assert.equal(typeof tpl.slotAssignment, "object");
    }
  });
});
