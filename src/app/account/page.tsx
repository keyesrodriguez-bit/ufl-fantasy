import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, H2, Loading, Page, btn, input, label } from "@/components/ui";
import { changePassword } from "./actions";

export default function AccountPage() {
  return (
    <Page>
      <BackLink href="/">Home</BackLink>
      <Suspense fallback={<Loading />}>
        <AccountContent />
      </Suspense>
    </Page>
  );
}

async function AccountContent() {
  const profile = await requireProfile("/account");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <>
      <H1 sub={user?.email}>{profile.display_name}</H1>
      <Card>
        <H2>Change password</H2>
        <p className="mb-3 text-sm text-muted">Got a temporary password from the commissioner? Swap it for your own here.</p>
        <ActionForm action={changePassword} submitLabel="Change password" buttonClassName={btn}>
          <div>
            <label className={label} htmlFor="current">
              Current password
            </label>
            <input id="current" name="current" type="password" required autoComplete="current-password" className={input} />
          </div>
          <div>
            <label className={label} htmlFor="next">
              New password
            </label>
            <input id="next" name="next" type="password" required minLength={8} autoComplete="new-password" className={input} />
            <p className="mt-1 text-xs text-muted">At least 8 characters.</p>
          </div>
          <div>
            <label className={label} htmlFor="confirm">
              New password again
            </label>
            <input id="confirm" name="confirm" type="password" required minLength={8} autoComplete="new-password" className={input} />
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
