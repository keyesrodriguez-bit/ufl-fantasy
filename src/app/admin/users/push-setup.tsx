"use client";

import { useState, useTransition } from "react";
import { btn, btnGhost } from "@/components/ui";
import { adminSetPushKeys } from "../users-actions";

const toB64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * One-time setup for phone notifications. Makes a VAPID key pair in this browser, saves the
 * public key and a hash of the private key to the database, and shows the private key once so
 * the admin can paste it into Vercel (env VAPID_PRIVATE_KEY). It's never sent to the server.
 */
export function PushSetup({ hasKeys, serverHasKey }: { hasKeys: boolean; serverHasKey: boolean }) {
  const [priv, setPriv] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const make = () => {
    if (hasKeys && !window.confirm("Make a new key pair? Every device will need to turn notifications on again.")) return;
    start(async () => {
      setMsg(null);
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const pub = toB64url(await crypto.subtle.exportKey("raw", pair.publicKey));
      const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
      const d = jwk.d!;
      const hash = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(d)));
      const res = await adminSetPushKeys(pub, hash);
      if (res?.error) return setMsg(res);
      setPriv(d);
    });
  };

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">
        Status:{" "}
        <span className="font-semibold text-ink">
          {hasKeys ? "keys made" : "no keys yet"} · {serverHasKey ? "Vercel has the private key" : "Vercel doesn't have the private key yet"}
        </span>
      </p>
      {!priv && (
        <button className={hasKeys ? btnGhost : btn} onClick={make} disabled={pending}>
          {pending ? "Making keys…" : hasKeys ? "Make a new key pair" : "Set up notifications"}
        </button>
      )}
      {priv && (
        <div className="space-y-2 rounded-md border border-warn/40 bg-warn-soft p-3">
          <p className="font-semibold text-warn">Copy this private key now. It won&apos;t be shown again.</p>
          <code className="block rounded bg-surface px-2 py-1.5 font-mono text-xs break-all select-all">{priv}</code>
          <button
            className={btnGhost}
            onClick={async () => {
              await navigator.clipboard.writeText(priv);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Vercel → ufl-fantasy → Settings → Environment Variables → Add.</li>
            <li>
              Key <code className="font-mono">VAPID_PRIVATE_KEY</code>, value = the key above, all environments, Save.
            </li>
            <li>Deployments → latest → ⋯ → Redeploy.</li>
            <li>Then Account → Turn on notifications → Send a test.</li>
          </ol>
        </div>
      )}
      {msg?.error && (
        <p role="alert" className="font-medium text-danger">
          {msg.error}
        </p>
      )}
    </div>
  );
}
