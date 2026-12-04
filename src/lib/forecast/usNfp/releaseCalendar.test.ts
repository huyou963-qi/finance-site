import assert from "node:assert/strict";
import test from "node:test";
import { parseNfpActual, parseNfpReleaseCalendar } from "./releaseCalendar";

test("BLS calendar uses the named reference month and New York release time", () => {
  const calendar = parseNfpReleaseCalendar(`
    <table>
      <tr><th scope="row">March 2026</th><td>Apr. 03, 2026</td><td>08:30 AM</td></tr>
      <tr><th scope="row">November 2026</th><td><a href="/example">Dec. 04, 2026</a></td><td>08:30&nbsp;AM</td></tr>
    </table>
  `);
  assert.equal(calendar.get("2026-03-01")?.toISOString(), "2026-04-03T12:30:00.000Z");
  assert.equal(calendar.get("2026-11-01")?.toISOString(), "2026-12-04T13:30:00.000Z");
  assert.throws(() => parseNfpReleaseCalendar("<html>Unavailable</html>"), /did not contain/);
});

test("BLS data accepts only the current reference month and publication date", () => {
  const report = `
    <table>
      <tr><th>Category</th><th>Oct. 2026 <sup>(p)</sup></th><th>Nov. 2026 <sup>(p)</sup></th></tr>
      <tr><th>Total nonfarm</th><td>144</td><td>−6</td></tr>
      <tr><th>Total private</th><td>141</td><td>6</td></tr>
    </table>
    <p>Last Modified Date: December 04, 2026</p>
  `;
  const date = new Date("2026-12-04T13:30:00Z");
  assert.equal(parseNfpActual(report, "2026-11-01", date), -6);
  assert.equal(parseNfpActual(report, "2026-10-01", date), null);
  assert.equal(parseNfpActual(report, "2026-11-01", new Date("2026-12-05T13:30:00Z")), null);
});
