import { type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { healthProblems, type Health } from "@/lib/health";

/**
 * Health check for the GitHub "Health check" workflow (and you, in a browser).
 *   /api/health                 → database reachable + waiver cron job present and on
 *   /api/health?expect=waivers  → also requires a successful waiver run in the last 6 hours
 * Returns 200 when healthy, 503 with a list of problems otherwise. Shows no league data.
 * Each call is also a database read, so it doubles as a keep-alive.
 */
export async function GET(request: NextRequest) {
  const expectWaivers = request.nextUrl.searchParams.get("expect") === "waivers";
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const { data, error } = await supabase.rpc("ops_health");
  if (error) return Response.json({ ok: false, problems: [`Database: ${error.message}`] }, { status: 503 });

  const health = data as Health;
  const problems = healthProblems(health, new Date(), expectWaivers ? 6 : undefined);
  return Response.json({ ok: problems.length === 0, problems, ...health }, { status: problems.length ? 503 : 200 });
}
