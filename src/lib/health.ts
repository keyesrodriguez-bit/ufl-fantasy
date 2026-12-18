// Pure check for /api/health, kept separate so it can be unit-tested.
export type Health = {
  db_time: string;
  waiver_job: { schedule: string; active: boolean } | null;
  last_waiver_run: {
    status: string;
    started: string;
    ended: string | null;
    message: string;
    /** Claims that run processed, all leagues (014). */
    claims?: { won: number; lost: number; invalid: number } | null;
  } | null;
};

/** Problems with the waiver cron. `expectRunWithinHours` = also require a successful run that recently. */
export function healthProblems(h: Health, now: Date, expectRunWithinHours?: number): string[] {
  const out: string[] = [];
  if (!h.waiver_job) out.push("Waiver cron job 'ufl-waivers' is missing.");
  else if (!h.waiver_job.active) out.push("Waiver cron job 'ufl-waivers' is turned off.");
  if (expectRunWithinHours !== undefined) {
    const run = h.last_waiver_run;
    if (!run) out.push("Waivers have never run.");
    else {
      const ageH = (now.getTime() - new Date(run.started).getTime()) / 36e5;
      if (ageH > expectRunWithinHours) out.push(`Last waiver run was ${ageH.toFixed(1)} hours ago (expected within ${expectRunWithinHours}).`);
      if (run.status !== "succeeded") out.push(`Last waiver run ${run.status}: ${run.message || "no message"}`);
    }
  }
  return out;
}
