import { createClient } from "@supabase/supabase-js";

/**
 * Daily keep-alive (Vercel Cron, see vercel.json). Supabase pauses Free-plan projects
 * after about a week with no database activity; this makes one tiny read per day so
 * the app and the waiver cron stay up through the offseason.
 * If CRON_SECRET is set in Vercel, only Vercel Cron (which sends it) can call this.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  // ufl_teams is public-read; one row is enough to count as activity.
  const { error } = await supabase.from("ufl_teams").select("id").limit(1);
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  return Response.json({ ok: true, at: new Date().toISOString() });
}
