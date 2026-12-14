import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForeignIssuerFilingError, ingestOwnershipDocument, mergeOwnershipCoverage, resolveSingleFloatSecurityClass } from "./ownershipSync";
import type { OwnershipCoverage } from "./ownershipTypes";

/**
 * 持股超 10% 的机构要为被投公司提交 Form 4，这些申报同时索引在申报人自己的 CIK 下，
 * 按 CIK 拉取时必然连带取到。拒绝它们是对的，但必须与「解析失败」区分开——
 * 曾经混为一谈，导致 BAC/GS/BX 等 162 只股票的 coverage.complete 恒为 false，
 * 进而让 supplyRatio90/sellingAdv30 永久返回 null。
 */
const FOREIGN_ISSUER_XML = `<?xml version="1.0"?>
<ownershipDocument>
  <issuer>
    <issuerCik>0000074585</issuerCik>
    <issuerTradingSymbol>ONEIDA</issuerTradingSymbol>
  </issuer>
  <reportingOwner>
    <reportingOwnerId>
      <rptOwnerCik>0000070858</rptOwnerCik>
      <rptOwnerName>BANK OF AMERICA CORP</rptOwnerName>
    </reportingOwnerId>
    <reportingOwnerRelationship>
      <isDirector>0</isDirector>
      <isOfficer>0</isOfficer>
      <isTenPercentOwner>1</isTenPercentOwner>
    </reportingOwnerRelationship>
  </reportingOwner>
  <nonDerivativeTable>
    <nonDerivativeTransaction>
      <transactionDate><value>2006-05-11</value></transactionDate>
      <transactionCoding>
        <transactionCode>S</transactionCode>
      </transactionCoding>
      <transactionAmounts>
        <transactionShares><value>1000</value></transactionShares>
        <transactionPricePerShare><value>12.34</value></transactionPricePerShare>
        <transactionAcquiredDisposedCode><value>D</value></transactionAcquiredDisposedCode>
      </transactionAmounts>
      <postTransactionAmounts>
        <sharesOwnedFollowingTransaction><value>5000</value></sharesOwnedFollowingTransaction>
      </postTransactionAmounts>
    </nonDerivativeTransaction>
  </nonDerivativeTable>
</ownershipDocument>`;

describe("ingestOwnershipDocument 的发行人归属判定", () => {
  it("发行人不是本公司时抛 ForeignIssuerFilingError，供调用方按跳过而非失败处理", async () => {
    // 以 BAC 自己的 CIK 去摄入一份发行人为 ONEIDA 的申报（真实案例 0000070858-06-000161）
    await assert.rejects(
      () =>
        ingestOwnershipDocument(
          {
            cik: "0000070858",
            symbol: "BAC",
            accession: "0000070858-06-000161",
            form: "4",
            filedAt: "2006-05-15",
            primaryDocument: null,
          },
          FOREIGN_ISSUER_XML,
        ),
      (e: unknown) => {
        assert.ok(
          e instanceof ForeignIssuerFilingError,
          `应为 ForeignIssuerFilingError，实际是 ${e instanceof Error ? e.name : typeof e}`,
        );
        return true;
      },
    );
  });
});

describe("mergeOwnershipCoverage 保留历史完整覆盖起点", () => {
  const prev: OwnershipCoverage = {
    since: "2006-01-01",
    through: "2026-12-12",
    checkedAt: "2026-12-12T19:20:00Z",
    complete: true,
    discovered: 400,
    parsed: 400,
    failed: 0,
  };
  const next: OwnershipCoverage = {
    since: "2025-01-01",
    through: "2026-12-13",
    checkedAt: "2026-12-13T19:20:00Z",
    complete: true,
    discovered: 45,
    parsed: 45,
    failed: 0,
  };

  it("增量同步完成且与旧完整覆盖衔接时保留更早的 prev.since", () => {
    const merged = mergeOwnershipCoverage(prev, next, { since: "2025-01-01" });
    assert.equal(merged.since, "2006-01-01");
    assert.equal(merged.through, "2026-12-13");
    assert.equal(merged.complete, true);
  });

  it("新旧覆盖存在未衔接缺口时不合并 prev.since", () => {
    const gappedPrev = { ...prev, through: "2024-06-30" };
    const merged = mergeOwnershipCoverage(gappedPrev, next, { since: "2025-01-01" });
    assert.equal(merged.since, "2025-01-01");
  });

  it("本次同步未完成时不继承 prev.since", () => {
    const failedNext = { ...next, complete: false, failed: 1 };
    const merged = mergeOwnershipCoverage(prev, failedNext, { since: "2025-01-01" });
    assert.equal(merged.since, "2025-01-01");
    assert.equal(merged.complete, false);
  });
});

describe("resolveSingleFloatSecurityClass 单类股流通股匹配", () => {
  it("归一拼写与面值变体并排除过期历史旧简称（NVDA/AMZN/META 实证场景）", () => {
    const nvdaRows = [
      { transactionDate: "2026-11-01", transactionCode: "S", evidence: { security: "Common Stock", derivative: false } },
      { transactionDate: "2026-10-01", transactionCode: "S", evidence: { security: "Comon Stock", derivative: false } },
      { transactionDate: "2026-09-01", transactionCode: "M", evidence: { security: "Restricted Stock Units", derivative: false } },
    ];
    assert.equal(resolveSingleFloatSecurityClass(nvdaRows, "2026-12-13"), "common stock");

    const amznRows = [
      { transactionDate: "2026-11-01", transactionCode: "S", evidence: { security: "Common Stock", derivative: false } },
      { transactionDate: "2026-05-01", transactionCode: "S", evidence: { security: "Common Stock, par. value $.01 per share", derivative: false } },
    ];
    assert.equal(resolveSingleFloatSecurityClass(amznRows, "2026-12-13"), "common stock");

    const metaRows = [
      { transactionDate: "2020-08-01", transactionCode: "S", evidence: { security: "FB", derivative: false } },
      { transactionDate: "2026-11-01", transactionCode: "S", evidence: { security: "Class A Common Stock", derivative: false } },
      { transactionDate: "2026-10-01", transactionCode: "S", evidence: { security: "Clas A Common Stock", derivative: false } },
    ];
    assert.equal(resolveSingleFloatSecurityClass(metaRows, "2026-12-13"), "class a common stock");
  });

  it("近 365 天多类股同时有 P/S 交易时返回 null（如 LEN Class A + Class B）", () => {
    const lenRows = [
      { transactionDate: "2026-09-21", transactionCode: "P", evidence: { security: "Class A Common Stock", derivative: false } },
      { transactionDate: "2026-09-21", transactionCode: "P", evidence: { security: "Class B Common Stock", derivative: false } },
    ];
    assert.equal(resolveSingleFloatSecurityClass(lenRows, "2026-12-13"), null);
  });
});
