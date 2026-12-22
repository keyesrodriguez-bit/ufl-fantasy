// Who's on waivers and until when. The rules live in the database (waiver_wire(), 023):
// a player is on waivers once his game kicks off (until Wednesday's run) or for 24 hours after
// another team drops him. Everyone else is a free agent and can be added right away.

export type WaiverStatus = {
  /** When his waivers end. In the past for a locked player = as soon as the week is final. */
  clearsAt: string;
  /** His game this week has started. */
  locked: boolean;
};
/** By player id. Not listed = free agent. */
export type WaiverWire = Record<number, WaiverStatus>;

/** "Wed 9 AM", "Thu 3:12 PM" (Eastern) */
export function shortEastern(iso: string): string {
  const s = new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" });
  return s.replace(",", "").replace(":00", "").replace(/\u202f/g, " ");
}

/** Finishes "On waivers until …" */
export function waiverUntil(w: WaiverStatus, now: number): string {
  return w.locked && new Date(w.clearsAt).getTime() <= now ? "the week is final" : `${shortEastern(w.clearsAt)} ET`;
}

/** Finishes "Your claim runs …" */
export function claimRuns(w: WaiverStatus, now: number): string {
  return w.locked && new Date(w.clearsAt).getTime() <= now ? "as soon as the week is final" : `${shortEastern(w.clearsAt)} ET`;
}
