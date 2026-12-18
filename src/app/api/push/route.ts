import { sendDuePushes } from "@/lib/push";

/**
 * Daily push run (Vercel Cron, see vercel.json; ~9–10 AM ET): waiver results and lineup
 * warnings for games in the next 30 hours. Trade and draft notifications also go out right
 * after the action that causes them. Everything is deduplicated in the database, so calling
 * this more often is harmless. If CRON_SECRET is set, only Vercel Cron can call it.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    const r = await sendDuePushes({ lineups: true });
    return Response.json({ ok: true, ...r, at: new Date().toISOString() });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
