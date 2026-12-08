"use client";

import { useActionState, type ReactNode } from "react";

export type ActionResult = { error?: string; ok?: string } | null;
type Action = (prev: ActionResult, formData: FormData) => Promise<ActionResult>;

/**
 * A form wired to a server action: shows a pending state on the submit
 * button and the action's error/success message under the fields.
 */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = "Working…",
  buttonClassName,
  className = "space-y-4",
  confirmText,
}: {
  action: Action;
  children?: ReactNode;
  submitLabel: string;
  pendingLabel?: string;
  buttonClassName: string;
  className?: string;
  /** Ask "are you sure?" before running (for deletes). */
  confirmText?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      action={formAction}
      className={className}
      onSubmit={confirmText ? (e) => { if (!window.confirm(confirmText)) e.preventDefault(); } : undefined}
    >
      {children}
      <button type="submit" disabled={pending} className={buttonClassName}>
        {pending ? pendingLabel : submitLabel}
      </button>
      {state?.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {state?.ok && <p className="text-sm text-brand">{state.ok}</p>}
    </form>
  );
}
