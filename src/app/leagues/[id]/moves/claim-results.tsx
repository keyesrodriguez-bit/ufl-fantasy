import { Card, H2 } from "@/components/ui";

export type Claim = {
  id: number;
  add_player_id: number;
  drop_player_id: number | null;
  team_rank: number;
  status: "pending" | "won" | "lost" | "invalid" | "cancelled";
  note: string | null;
  week: number;
};
export const CLAIM_SELECT = "id, add_player_id, drop_player_id, team_rank, status, note, week";

const STATUS_STYLE: Record<string, string> = { won: "text-brand", lost: "text-muted", invalid: "text-danger", cancelled: "text-muted" };

/** How the team's latest claims turned out. */
export function ClaimResults({ claims, name }: { claims: Claim[]; name: (playerId: number) => string }) {
  if (claims.length === 0) return null;
  return (
    <Card className="mb-5">
      <H2>Claim results</H2>
      <ul className="space-y-1 text-sm">
        {claims.map((c) => (
          <li key={c.id}>
            <span className={`font-semibold capitalize ${STATUS_STYLE[c.status] ?? ""}`}>{c.status}</span>: {name(c.add_player_id)}
            {c.note && c.status !== "won" && <span className="text-xs text-muted"> · {c.note}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
