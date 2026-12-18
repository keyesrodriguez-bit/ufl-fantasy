"use server";

import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/components/action-form";

export async function changePassword(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  if (next.length < 8) return { error: "New password must be at least 8 characters." };
  if (next !== confirm) return { error: "The two new passwords don't match." };
  if (next === current) return { error: "Pick a password different from your current one." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { error: "Sign in again, then try." };

  // Prove it's really you before changing it.
  const { error: wrong } = await supabase.auth.signInWithPassword({ email: user.email, password: current });
  if (wrong) return { error: "Your current password isn't right." };

  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) return { error: error.message };
  return { ok: "Password changed. Use the new one next time you sign in." };
}

// ---------------- Phone notifications (016) ----------------

export async function savePushSubscription(sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.keys.p256dh,
    p_auth: sub.keys.auth,
  });
  if (error) return { error: error.message };
  return { ok: "Notifications are on for this device." };
}

export async function deletePushSubscription(endpoint: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_push_subscription", { p_endpoint: endpoint });
  if (error) return { error: error.message };
  return { ok: "Notifications are off for this device." };
}

export async function sendPushTest(): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in again, then try." };
  const { sendTestPush } = await import("@/lib/push");
  try {
    const r = await sendTestPush(user.id);
    if (!r.configured) return { error: "Notifications aren't set up on the server yet (the admin needs to finish setup)." };
    if (r.sent === 0) return { error: "No device got it. Turn notifications off and on again on this device." };
    return { ok: `Sent to ${r.sent} device${r.sent === 1 ? "" : "s"}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't send." };
  }
}
