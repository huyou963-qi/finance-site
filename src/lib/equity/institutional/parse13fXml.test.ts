import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  find13fInfoTableXmlName,
  parse13fXmlDate,
  parseInfoTableXml,
  parsePrimaryDocXml,
} from "./parse13fXml";

describe("parse13fXmlDate", () => {
  it("支持 MM-DD-YYYY 与 YYYY-MM-DD", () => {
    assert.equal(parse13fXmlDate("09-30-2025"), "2025-09-30");
    assert.equal(parse13fXmlDate("2025-09-30"), "2025-09-30");
    assert.equal(parse13fXmlDate("invalid"), null);
  });
});

describe("parsePrimaryDocXml", () => {
  it("解析带命名空间前缀的 13F-HR/A (NEW HOLDINGS) 与保密标记", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <ns1:edgarSubmission xmlns:ns1="http://www.sec.gov/edgar/thirteenffiler">
      <ns1:headerData>
        <ns1:submissionType>13F-HR/A</ns1:submissionType>
        <ns1:filerInfo>
          <ns1:filer>
            <ns1:credentials><ns1:cik>0001067983</ns1:cik></ns1:credentials>
          </ns1:filer>
          <ns1:periodOfReport>09-30-2025</ns1:periodOfReport>
        </ns1:filerInfo>
      </ns1:headerData>
      <ns1:formData>
        <ns1:coverPage>
          <ns1:reportCalendarOrQuarter>09-30-2025</ns1:reportCalendarOrQuarter>
          <ns1:isAmendment>true</ns1:isAmendment>
          <ns1:amendmentNo>1</ns1:amendmentNo>
          <ns1:amendmentInfo>
            <ns1:amendmentType>NEW HOLDINGS</ns1:amendmentType>
          </ns1:amendmentInfo>
          <ns1:filingManager>
            <ns1:name>Berkshire Hathaway Inc</ns1:name>
            <ns1:address>
              <ns1:city>OMAHA</ns1:city>
              <ns1:stateOrCountry>NE</ns1:stateOrCountry>
            </ns1:address>
          </ns1:filingManager>
        </ns1:coverPage>
        <ns1:summaryPage>
          <ns1:tableEntryTotal>1</ns1:tableEntryTotal>
          <ns1:tableValueTotal>6700000000</ns1:tableValueTotal>
          <ns1:isConfidentialOmitted>true</ns1:isConfidentialOmitted>
        </ns1:summaryPage>
      </ns1:formData>
    </ns1:edgarSubmission>`;

    const parsed = parsePrimaryDocXml(xml, { filerCik: "1067983", filedAtIso: "2026-02-14" });
    assert.equal(parsed.submissionType, "13F-HR/A");
    assert.equal(parsed.filerCik, "0001067983");
    assert.equal(parsed.filerName, "Berkshire Hathaway Inc");
    assert.equal(parsed.periodEndIso, "2025-09-30");
    assert.equal(parsed.isAmendment, true);
    assert.equal(parsed.amendmentType, "NEW HOLDINGS");
    assert.equal(parsed.amendmentNo, 1);
    assert.equal(parsed.isConfidentialOmitted, true);
    assert.equal(parsed.tableEntryTotal, 1);
    assert.equal(parsed.tableValueTotalUsd, 6_700_000_000);
    assert.equal(parsed.city, "OMAHA");
    assert.equal(parsed.stateOrCountry, "NE");
  });

  it("2023-01-03 之前申报自动将千元汇总市值 ×1000 归一到美元", () => {
    const xml = `<edgarSubmission><formData><summaryPage><tableEntryTotal>10</tableEntryTotal><tableValueTotal>500000</tableValueTotal></summaryPage></formData></edgarSubmission>`;
    const parsed = parsePrimaryDocXml(xml, {
      filerCik: "1067983",
      filedAtIso: "2022-11-14",
      periodEndIso: "2022-09-30",
      filerName: "TEST FUND",
    });
    assert.equal(parsed.tableValueTotalUsd, 500_000_000);
  });
});

describe("parseInfoTableXml", () => {
  it("聚合同一 CUSIP 多投资决定权分行，分开保留期权 CALL/PUT，跳过 PRN 债券", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <n1:informationTable xmlns:n1="http://www.sec.gov/edgar/document/thirteenf/informationtable">
      <n1:infoTable>
        <n1:nameOfIssuer>APPLE INC</n1:nameOfIssuer>
        <n1:titleOfClass>COM</n1:titleOfClass>
        <n1:cusip>037833100</n1:cusip>
        <n1:value>1000000</n1:value>
        <n1:shrsOrPrnAmt><n1:sshPrnamt>5000</n1:sshPrnamt><n1:sshPrnamtType>SH</n1:sshPrnamtType></n1:shrsOrPrnAmt>
      </n1:infoTable>
      <n1:infoTable>
        <n1:nameOfIssuer>APPLE INC</n1:nameOfIssuer>
        <n1:titleOfClass>COM</n1:titleOfClass>
        <n1:cusip>037833100</n1:cusip>
        <n1:value>200000</n1:value>
        <n1:shrsOrPrnAmt><n1:sshPrnamt>1000</n1:sshPrnamt><n1:sshPrnamtType>SH</n1:sshPrnamtType></n1:shrsOrPrnAmt>
      </n1:infoTable>
      <n1:infoTable>
        <n1:nameOfIssuer>APPLE INC</n1:nameOfIssuer>
        <n1:titleOfClass>COM</n1:titleOfClass>
        <n1:cusip>037833100</n1:cusip>
        <n1:value>50000</n1:value>
        <n1:shrsOrPrnAmt><n1:sshPrnamt>250</n1:sshPrnamt><n1:sshPrnamtType>SH</n1:sshPrnamtType></n1:shrsOrPrnAmt>
        <n1:putCall>Put</n1:putCall>
      </n1:infoTable>
      <n1:infoTable>
        <n1:nameOfIssuer>SOME BOND</n1:nameOfIssuer>
        <n1:titleOfClass>NOTE</n1:titleOfClass>
        <n1:cusip>123456789</n1:cusip>
        <n1:value>999999</n1:value>
        <n1:shrsOrPrnAmt><n1:sshPrnamt>1000</n1:sshPrnamt><n1:sshPrnamtType>PRN</n1:sshPrnamtType></n1:shrsOrPrnAmt>
      </n1:infoTable>
    </n1:informationTable>`;

    const rows = parseInfoTableXml(xml, "2025-11-14", { includeOptions: true });
    assert.equal(rows.length, 2);
    const stock = rows.find((r) => r.putCall === "")!;
    assert.equal(stock.shares, 6000);
    assert.equal(stock.valueUsd, 1_200_000);
    const put = rows.find((r) => r.putCall === "PUT")!;
    assert.equal(put.shares, 250);
    assert.equal(put.valueUsd, 50_000);

    const stocksOnly = parseInfoTableXml(xml, "2025-11-14", { includeOptions: false });
    assert.equal(stocksOnly.length, 1);
  });

  it("忽略全表保密占位申报里的零股零值占位行（如 NBIM 2026Q3 cusip=000000000）", () => {
    const nbimPlaceholderXml = `<?xml version="1.0" encoding="UTF-8"?>
    <informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">
      <infoTable>
        <nameOfIssuer>NA</nameOfIssuer>
        <titleOfClass>NA</titleOfClass>
        <cusip>000000000</cusip>
        <value>0</value>
        <shrsOrPrnAmt><sshPrnamt>0</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt>
      </infoTable>
    </informationTable>`;
    const rows = parseInfoTableXml(nbimPlaceholderXml, "2026-11-13", { includeOptions: true });
    assert.equal(rows.length, 0);
  });
});

describe("find13fInfoTableXmlName", () => {
  it("优先匹配 infotable XML 并忽略 primary_doc 与 xsl 目录", () => {
    const name = find13fInfoTableXmlName(
      [
        { name: "primary_doc.xml", size: 4200 },
        { name: "xslForm13F_X02/primary_doc.xml", size: 5000 },
        { name: "form13fInfoTable.xml", size: 88000 },
        { name: "FilingSummary.xml", size: 3000 },
      ],
      "xslForm13F_X02/primary_doc.xml",
    );
    assert.equal(name, "form13fInfoTable.xml");
  });

  it("自定义文件名时回退到体积最大的非 primary_doc XML", () => {
    const name = find13fInfoTableXmlName(
      [
        { name: "primary_doc.xml", size: 4200 },
        { name: "34567.xml", size: 125000 },
      ],
      "primary_doc.xml",
    );
    assert.equal(name, "34567.xml");
  });
});
