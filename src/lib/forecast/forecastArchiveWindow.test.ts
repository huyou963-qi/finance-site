import assert from "node:assert/strict";
import test from "node:test";
import { easternArchiveDay, forecastArchiveWindow } from "./forecastArchiveWindow";

function calendar(releaseAt: string, title = "Gross Domestic Product", status = "matched") {
  return {
    calendarMatch: { releaseAt, title },
    calendarSync: { status, syncedAt: "2026-01-01T00:00:00Z" },
  };
}

test("archives on the preceding Eastern calendar date across UTC midnight and DST", () => {
  const summer = calendar("2026-07-14T12:30:00Z");
  assert.equal(forecastArchiveWindow("us-cpi", summer, new Date("2026-07-14T03:10:00Z"))?.targetPeriod.toISOString(),
    "2026-06-01T00:00:00.000Z");
  assert.equal(forecastArchiveWindow("us-cpi", summer, new Date("2026-07-14T04:10:00Z")), null);
  const winter = new Date("2026-12-04T13:30:00Z");
  assert.equal(easternArchiveDay(winter, new Date("2026-12-04T04:13:00Z")), "2026-12-03");
  assert.equal(easternArchiveDay(winter, new Date("2026-12-04T05:13:00Z")), null);
});

test("skips ordinary days and missing, failed or rescheduled calendars", () => {
  const now = new Date("2026-12-09T23:30:00Z");
  assert.equal(forecastArchiveWindow("us-cpi", null, now), null);
  assert.equal(forecastArchiveWindow("us-cpi", calendar("2026-12-10T13:30:00Z", "CPI", "fetch_failed"), now), null);
  assert.equal(forecastArchiveWindow("us-cpi", calendar("2026-12-11T13:30:00Z"), now), null);
  assert.equal(forecastArchiveWindow("us-cpi", calendar("2026-12-08T13:30:00Z"), now), null);
});

test("GDP archives the prior quarter for advance estimates and skips revision releases", () => {
  const january = new Date("2027-01-28T01:00:00Z");
  assert.equal(forecastArchiveWindow("us-gdp", calendar("2027-01-28T13:30:00Z"), january)?.targetPeriod.toISOString(),
    "2026-10-01T00:00:00.000Z");
  assert.equal(forecastArchiveWindow("us-gdp", calendar("2027-01-28T13:30:00Z", "GDP (Third Estimate)"), january), null);
  const february = new Date("2027-02-25T01:00:00Z");
  assert.equal(forecastArchiveWindow("us-gdp", calendar("2027-02-25T13:30:00Z"), february), null);
  assert.equal(forecastArchiveWindow("us-gdp", calendar("2027-02-25T13:30:00Z", "GDP (Advance Estimate)"), february)?.targetPeriod.toISOString(),
    "2026-10-01T00:00:00.000Z");
});
