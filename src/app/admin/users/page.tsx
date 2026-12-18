import { Suspense } from "react";
import { randomInt } from "node:crypto";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, H2, Loading, Page, btnGhost, btnSmall, input } from "@/components/ui";
import { formatEastern } from "@/lib/time";
import { AdminNav } from "../admin-nav";
import { setTempPassword } from "../users-actions";
import { BackupButton } from "./backup-button";
import { PushSetup } from "./push-setup";
import { pushConfigured } from "@/lib/push";

export default function AdminUsersPage() {
  return (
    <Page>
      <BackLink href="/">Home</BackLink>
      <Suspense fallback={<Loading />}>
        <UsersContent />
      </Suspense>
    </Page>
  );
}

type UserRow = {
  id: string;
  email: string;
  display_name: string | null;
  is_admin: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  teams: string | null;
};

// Easy to read aloud or text: no 0/O or 1/l/I.
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const tempPassword = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

async function UsersContent() {
  const profile = await requireProfile("/admin/users");
  if (!profile.is_admin) {
    return (
      <Card>
        <p className="text-sm text-muted">This page is for the site admin.</p>
      </Card>
    );
  }
  await connection(); // fresh suggested passwords on every visit

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_list_users");
  if (error) throw new Error(`Couldn't load accounts: ${error.message}`);
  const users = (data ?? []) as UserRow[];
  const { data: pubKey, error: pkErr } = await supabase.rpc("push_public_key");
  if (pkErr) throw new Error(`Couldn't load notification setup: ${pkErr.message}`);

  return (
    <>
      <H1 sub="Accounts, password resets and backups.">Admin</H1>
      <AdminNav active="/admin/users" />

      <Card className="mb-5">
        <H2>Backup</H2>
        <p className="mb-3 text-sm text-muted">
          The free Supabase plan keeps no backups. Download one before the draft, at season start, and before any big
          change. Keep the file private (it has everyone&apos;s email). It never includes passwords.
        </p>
        <BackupButton />
      </Card>

      <Card className="mb-5">
        <H2>Phone notifications</H2>
        <PushSetup hasKeys={!!pubKey} serverHasKey={pushConfigured()} />
      </Card>

      <Card>
        <H2 aside={<span className="text-xs text-muted">{users.length} {users.length === 1 ? "account" : "accounts"}</span>}>Accounts</H2>
        <p className="mb-4 text-sm text-muted">
          Password emails are off, so if a friend forgets theirs, set a temporary one here and text it to them. They
          can pick their own under Account.
        </p>
        <ul className="divide-y divide-line">
          {users.map((u) => (
            <li key={u.id} className="py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <div className="font-semibold text-ink">
                  {u.display_name ?? "(no name)"}
                  {u.is_admin && <span className="ml-2 rounded bg-ground px-1.5 py-0.5 text-[11px] font-semibold text-muted">ADMIN</span>}
                </div>
                <div className="text-xs text-muted">
                  {u.last_sign_in_at ? `Last in ${formatEastern(u.last_sign_in_at)}` : "Never signed in"}
                </div>
              </div>
              <div className="text-sm text-muted">{u.email}</div>
              {u.teams && <div className="text-xs text-muted">{u.teams}</div>}
              {u.id !== profile.id && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-medium text-brand">Set a temporary password</summary>
                  <ActionForm
                    action={setTempPassword}
                    submitLabel="Set password"
                    buttonClassName={`${btnGhost} ${btnSmall}`}
                    className="mt-2 flex flex-wrap items-start gap-2"
                    confirmText={`Set a new password for ${u.email}? Their old one stops working.`}
                  >
                    <input type="hidden" name="user_id" value={u.id} />
                    <input
                      name="password"
                      defaultValue={tempPassword()}
                      minLength={8}
                      required
                      autoComplete="off"
                      aria-label={`New password for ${u.email}`}
                      className={`${input} w-44 font-mono`}
                    />
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
