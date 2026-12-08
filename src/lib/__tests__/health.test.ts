import { describe, expect, it } from "vitest";
import { healthProblems, type Health } from "@/lib/health";

const now = new Date("2027-03-31T13:40:00Z");
const base: Health = {
  db_time: now.toISOString(),
  waiver_job: { schedule: "0 13 * * 3,4,5", active: true },
  last_waiver_run: { status: "succeeded", started: "2027-03-31T13:00:00Z", ended: "2027-03-31T13:00:01Z", message: "1 row" },
};

describe("healthProblems", () => {
  it("is healthy after a successful run this morning", () => {
    expect(healthProblems(base, now, 6)).toEqual([]);
  });
  it("flags a failed run", () => {
    const h = { ...base, last_waiver_run: { ...base.last_waiver_run!, status: "failed", message: "boom" } };
    expect(healthProblems(h, now, 6)).toEqual(["Last waiver run failed: boom"]);
  });
  it("flags a run that didn't happen today", () => {
    const h = { ...base, last_waiver_run: { ...base.last_waiver_run!, started: "2027-03-27T13:00:00Z" } };
    expect(healthProblems(h, now, 6)[0]).toMatch(/96\.7 hours ago/);
  });
  it("only checks recency when asked", () => {
    const h = { ...base, last_waiver_run: null };
    expect(healthProblems(h, now)).toEqual([]);
    expect(healthProblems(h, now, 6)).toEqual(["Waivers have never run."]);
  });
  it("flags a missing or disabled job", () => {
    expect(healthProblems({ ...base, waiver_job: null }, now)).toEqual(["Waiver cron job 'ufl-waivers' is missing."]);
    expect(healthProblems({ ...base, waiver_job: { schedule: "x", active: false } }, now)).toEqual(["Waiver cron job 'ufl-waivers' is turned off."]);
  });
});
