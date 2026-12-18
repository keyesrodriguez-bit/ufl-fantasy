"use server";

// Admin → Users: set a temporary password for someone locked out.
// The database function re-checks that the caller is an admin.
import { createClient } from "@/lib/supabase/server";
import { getProfile } from "@/lib/auth";
import type { ActionResult } from "@/components/action-form";

export async function setTempPassword(_p: ActionResult, fd: FormData): Promise<ActionResult> {
  const profile = await getProfile();
  if (!profile?.is_admin) return { error: "Admins only." };
  const user = String(fd.get("user_id") ?? "");
  const password = String(fd.get("password") ?? "");
  if (password.length < 8) return { error: "Use at least 8 characters." };
  if (user === profile.id) return { error: "Change your own password from Account instead." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_set_password", { p_user: user, p_password: password });
  if (error) return { error: error.message };
  return { ok: `Done. ${data} can sign in with that password now. Send it privately, and tell them to change it under Account.` };
}

/** Admin → Users: store a new push key pair's public key + private-key hash (016). */
export async function adminSetPushKeys(publicKey: string, privateSha256: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_push_keys", { p_public: publicKey, p_private_sha256: privateSha256 });
  if (error) return { error: error.message };
  return { ok: "Saved." };
}
