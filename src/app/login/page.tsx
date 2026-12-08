import { Suspense } from "react";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Card, Loading, btn, input, label } from "@/components/ui";
import { signIn, signUp } from "./actions";

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="mx-auto w-full max-w-sm px-4 py-10">
      <Suspense fallback={<Loading />}>
        <LoginForms searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

async function LoginForms({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" ? sp.next : "/";
  const mode = sp.mode === "signup" ? "signup" : "signin";
  const nextQs = next !== "/" ? `&next=${encodeURIComponent(next)}` : "";

  return (
    <>
      <h1 className="mb-1 text-2xl font-bold text-ink">
        {mode === "signup" ? "Create your account" : "Sign in"}
      </h1>
      <p className="mb-6 text-sm text-muted">
        {mode === "signup" ? (
          <>
            Already have one?{" "}
            <Link className="font-semibold text-brand" href={`/login?mode=signin${nextQs}`}>
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link className="font-semibold text-brand" href={`/login?mode=signup${nextQs}`}>
              Create an account
            </Link>
          </>
        )}
      </p>
      <Card>
        <ActionForm
          action={mode === "signup" ? signUp : signIn}
          submitLabel={mode === "signup" ? "Create account" : "Sign in"}
          buttonClassName={`${btn} w-full`}
        >
          <input type="hidden" name="next" value={next} />
          {mode === "signup" && (
            <div>
              <label className={label} htmlFor="display_name">
                Your name
              </label>
              <input id="display_name" name="display_name" required minLength={2} maxLength={40} className={input} placeholder="Keyes" />
            </div>
          )}
          <div>
            <label className={label} htmlFor="email">
              Email
            </label>
            <input id="email" name="email" type="email" required autoComplete="email" className={input} />
          </div>
          <div>
            <label className={label} htmlFor="password">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              className={input}
            />
            {mode === "signup" && <p className="mt-1 text-xs text-muted">At least 8 characters.</p>}
          </div>
        </ActionForm>
      </Card>
      {mode === "signin" && (
        <p className="mt-4 text-center text-xs text-muted">Forgot your password? Text the commissioner for a temporary one, then change it under Account.</p>
      )}
    </>
  );
}
