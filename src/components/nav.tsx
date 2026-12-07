import Link from "next/link";
import { getProfile } from "@/lib/auth";
import { signOut } from "@/app/login/actions";

export async function Nav() {
  const profile = await getProfile();
  return (
    <div className="flex items-center gap-3 text-sm">
      {profile ? (
        <>
          {profile.is_admin && (
            <Link href="/admin" className="font-medium text-zinc-600 hover:text-zinc-900">
              Admin
            </Link>
          )}
          <span className="hidden text-zinc-500 sm:inline">{profile.display_name}</span>
          <form action={signOut}>
            <button className="font-medium text-zinc-600 hover:text-zinc-900">Sign out</button>
          </form>
        </>
      ) : (
        <Link href="/login" className="font-semibold text-emerald-700">
          Sign in
        </Link>
      )}
    </div>
  );
}
