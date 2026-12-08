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
