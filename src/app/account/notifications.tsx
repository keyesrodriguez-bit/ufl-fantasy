"use client";

import { useEffect, useState, useTransition } from "react";
import { btn, btnGhost } from "@/components/ui";
import { deletePushSubscription, savePushSubscription, sendPushTest } from "./actions";

const b64urlToBytes = (s: string) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

const sameKey = (buf: ArrayBuffer | null, b64: string) => {
  if (!buf) return false;
  const a = new Uint8Array(buf);
  const b = b64urlToBytes(b64);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

type State = "loading" | "unsupported" | "ios-install" | "not-setup" | "denied" | "off" | "on";

/** Turn phone notifications on/off for this device, and send a test. */
export function NotificationsCard({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>("loading");
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    (async () => {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(ios && !standalone ? "ios-install" : "unsupported");
        return;
      }
      if (!publicKey) return setState("not-setup");
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/");
      let sub = await reg?.pushManager.getSubscription();
      if (!reg || !sub) return setState("off");
      // Self-heal: if the admin made new keys, this device's subscription is for the old key
      // (and the server dropped it). Re-subscribe with the current key; either way, re-save it.
      if (!sameKey(sub.options.applicationServerKey, publicKey)) {
        await sub.unsubscribe();
        if (Notification.permission !== "granted") return setState("off");
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
      }
      const res = await savePushSubscription(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
      setState(res?.error ? "off" : "on");
    })().catch(() => setState("unsupported"));
  }, [publicKey]);

  const turnOn = () =>
    start(async () => {
      setMsg(null);
      try {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          setState(perm === "denied" ? "denied" : "off");
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey!) });
        const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
        const res = await savePushSubscription(json);
        setMsg(res);
        if (!res?.error) setState("on");
      } catch (e) {
        setMsg({ error: e instanceof Error ? e.message : "Couldn't turn notifications on." });
      }
    });

  const turnOff = () =>
    start(async () => {
      setMsg(null);
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await deletePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
      setMsg({ ok: "Notifications are off for this device." });
    });

  const test = () =>
    start(async () => {
      setMsg(null);
      setMsg(await sendPushTest());
    });

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        Get a ping for trade offers, answered offers, waiver results, when you&apos;re on the clock in the draft, and the morning a
        game is coming up if your lineup has an empty slot or a starter with no game. Turn it on for each phone or computer
        you use.
      </p>
      {state === "loading" && <p className="text-sm text-muted">Checking this device…</p>}
      {state === "ios-install" && (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
          On iPhone, notifications only work from the home-screen app: tap Share → <span className="font-semibold">Add to Home Screen</span>,
          open UFL Fantasy from there, sign in, and come back to this page.
        </p>
      )}
      {state === "unsupported" && <p className="text-sm text-muted">This browser can&apos;t do notifications.</p>}
      {state === "not-setup" && <p className="text-sm text-muted">Notifications aren&apos;t set up for the app yet. Check back soon.</p>}
      {state === "denied" && (
        <p className="rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
          Notifications are blocked for this site. Allow them in your browser or phone settings, then reload this page.
        </p>
      )}
      {state === "off" && (
        <button className={btn} onClick={turnOn} disabled={pending}>
          {pending ? "Turning on…" : "Turn on notifications"}
        </button>
      )}
      {state === "on" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-brand">On for this device</span>
          <button className={btnGhost} onClick={test} disabled={pending}>
            Send a test
          </button>
          <button className={btnGhost} onClick={turnOff} disabled={pending}>
            Turn off
          </button>
        </div>
      )}
      {msg?.error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {msg.error}
        </p>
      )}
      {msg?.ok && <p className="text-sm font-medium text-brand">{msg.ok}</p>}
    </div>
  );
}
