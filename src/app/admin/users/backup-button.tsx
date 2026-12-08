"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { btn } from "@/components/ui";

/**
 * Downloads every app table as one JSON file, straight from the database to your
 * browser (no size limit from the web server). Admin-only in the database.
 */
export function BackupButton() {
  const [state, setState] = useState<{ busy?: boolean; error?: string; ok?: string }>({});

  async function download() {
    setState({ busy: true });
    const { data, error } = await createClient().rpc("admin_export");
    if (error) return setState({ error: error.message });
    const json = JSON.stringify(data, null, 1);
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = `${day}-ufl-fantasy-backup.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    const tables = (data as { tables: Record<string, unknown[]> }).tables;
    const rows = Object.values(tables).reduce((n, t) => n + t.length, 0);
    setState({ ok: `Saved ${a.download}: ${Object.keys(tables).length} tables, ${rows.toLocaleString()} rows, ${(json.length / 1024).toFixed(0)} KB.` });
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={download} disabled={state.busy} className={btn}>
        {state.busy ? "Exporting…" : "Download backup"}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      )}
      {state.ok && <p className="text-sm text-brand">{state.ok}</p>}
    </div>
  );
}
