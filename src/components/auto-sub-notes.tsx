import { createClient } from "@/lib/supabase/server";
import { AUTO_SUB_LABEL, type AutoSub } from "@/lib/auto-subs";

/** Both teams' auto-subs under a matchup. Nothing when neither team has one. */
export async function AutoSubNotes({ sides }: { sides: { label: string; pairs: AutoSub[] }[] }) {
  const ids = sides.flatMap((s) => s.pairs.flatMap((a) => [a.starterId, a.subId]));
  if (!ids.length) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("players").select("id, full_name").in("id", ids);
  if (error) throw new Error(`Couldn't load auto-subs: ${error.message}`);
  const name = new Map((data ?? []).map((p) => [p.id as number, p.full_name as string]));
  return (
    <div className="rounded-card border border-line bg-surface px-4 py-3">
      <h3 className="font-display text-[13px] font-bold uppercase tracking-[0.08em] text-muted">Auto-subs</h3>
      {sides
        .filter((s) => s.pairs.length > 0)
        .map((s) => (
          <div key={s.label} className="mt-1.5 text-sm">
            <div className="text-xs text-muted">{s.label}</div>
            <ul>
              {s.pairs.map((a) => (
                <li key={a.starterId}>
                  <span className="font-semibold">{name.get(a.subId)}</span> for {name.get(a.starterId)}
                  {AUTO_SUB_LABEL[a.state] && <span className="text-muted"> · {AUTO_SUB_LABEL[a.state]}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      {sides.some((s) => s.pairs.some((a) => a.state === "going_in")) && (
        <p className="mt-2 text-xs text-muted">A sub&apos;s points are added when the week is finalized.</p>
      )}
    </div>
  );
}
