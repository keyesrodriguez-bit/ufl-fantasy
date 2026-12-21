import "server-only";
import { createClient as createAnon } from "@supabase/supabase-js";
import { sendNotification, WebPushError } from "web-push";

// Web push (phone notifications). The VAPID private key lives only in Vercel's env
// (VAPID_PRIVATE_KEY); the database keeps the public key and a hash of the private key,
// and its push functions only answer callers who send the matching private key (016 SQL).

export type PushMessage = { title: string; body: string; url: string };
type Target = { endpoint: string; p256dh: string; auth: string };

/** Signed-out client for the key-guarded functions (the caller sends the VAPID private key). */
export function anonDb() {
  return createAnon(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
}

export const pushConfigured = () => !!process.env.VAPID_PRIVATE_KEY;

async function vapid() {
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!privateKey) return null;
  const { data, error } = await anonDb().rpc("push_public_key");
  if (error || !data) return null;
  return { subject: "mailto:noreply@ufl-fantasy.vercel.app", publicKey: data as string, privateKey };
}

async function sendAll(items: (PushMessage & Target)[]) {
  const v = await vapid();
  if (!v) return { sent: 0, gone: 0, failed: 0 };
  let sent = 0, gone = 0, failed = 0;
  await Promise.all(
    items.map(async (m) => {
      try {
        await sendNotification(
          { endpoint: m.endpoint, keys: { p256dh: m.p256dh, auth: m.auth } },
          JSON.stringify({ title: m.title, body: m.body, url: m.url }),
          { vapidDetails: v, TTL: 60 * 60 * 12, urgency: "normal" },
        );
        sent++;
      } catch (e) {
        if (e instanceof WebPushError && (e.statusCode === 404 || e.statusCode === 410)) {
          gone++;
          await anonDb().rpc("push_gone", { p_key: v.privateKey, p_endpoint: m.endpoint });
        } else {
          failed++;
          console.error("push failed", e instanceof Error ? e.message : e);
        }
      }
    }),
  );
  return { sent, gone, failed };
}

/** Send everything that's due (new offers, answered offers, waiver results, on the clock; lineups if asked). */
export async function sendDuePushes(opts: { lineups?: boolean } = {}) {
  const key = process.env.VAPID_PRIVATE_KEY;
  if (!key) return { configured: false as const };
  const { data, error } = await anonDb().rpc("push_due", { p_key: key, p_lineups: !!opts.lineups });
  if (error) throw new Error(`push_due: ${error.message}`);
  const rows = (data ?? []) as (PushMessage & Target & { user_id: string })[];
  return { configured: true as const, due: rows.length, ...(await sendAll(rows)) };
}

/** Best-effort send after a user action; never throws (notifications must not break the action). */
export async function sendDuePushesQuietly() {
  try {
    await sendDuePushes();
  } catch (e) {
    console.error("push", e instanceof Error ? e.message : e);
  }
}

/** "Week N stats are in" to admins, once per week (021 SQL). */
export async function sendScoresReady() {
  const key = process.env.VAPID_PRIVATE_KEY;
  if (!key) return { sent: 0 };
  const { data, error } = await anonDb().rpc("scores_ready_due", { p_key: key });
  if (error) throw new Error(`scores_ready_due: ${error.message}`);
  return sendAll((data ?? []) as (PushMessage & Target)[]);
}

/** A test message to one user's devices. */
export async function sendTestPush(userId: string) {
  const key = process.env.VAPID_PRIVATE_KEY;
  if (!key) return { configured: false as const, sent: 0 };
  const { data, error } = await anonDb().rpc("push_targets", { p_key: key, p_user: userId });
  if (error) throw new Error(error.message);
  const targets = (data ?? []) as Target[];
  const r = await sendAll(targets.map((t) => ({ ...t, title: "UFL Fantasy", body: "Notifications are on. 🏈", url: "/" })));
  return { configured: true as const, devices: targets.length, ...r };
}
