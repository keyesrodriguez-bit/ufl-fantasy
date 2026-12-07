import Link from "next/link";
import { getProfile } from "@/lib/auth";
import { signOut } from "@/app/login/actions";

export async function Nav() {
  const profile = await getProfile();
  return (
    <div className="flex items-center gap-1 text-sm">
      {profile ? (
        <>
          {profile.is_admin && (
            <Link href="/admin" className="rounded-md px-2.5 py-1.5 font-medium text-ink-muted hover:bg-ink-2 hover:text-white">
              Admin
            </Link>
          )}
          <span className="hidden px-2 text-ink-dim sm:inline">{profile.display_name}</span>
          <form action={signOut}>
            <button className="rounded-md px-2.5 py-1.5 font-medium text-ink-muted hover:bg-ink-2 hover:text-white">Sign out</button>
          </form>
        </>
      ) : (
        <Link href="/login" className="rounded-md px-2.5 py-1.5 font-semibold text-white">
          Sign in
        </Link>
      )}
    </div>
  );
}
