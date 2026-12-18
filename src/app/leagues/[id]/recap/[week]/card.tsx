// The weekly recap card, drawn by next/og (Satori): flexbox only, inline styles, no Tailwind.
// 1080×1920 (phone story size; also reads fine in a group chat). "Premium Broadcast" colors,
// copied from the tokens in src/app/globals.css.
import type { Recap } from "@/lib/recap";

export const CARD = { width: 1080, height: 1920 };

const C = {
  ink: "#0b1b33",
  ink2: "#13284a",
  inkLine: "#1e3357",
  inkMuted: "#b8c3d6",
  brand: "#c8162b",
  win: "#ff5a63",
  ground: "#f2f4f7",
  surface: "#ffffff",
  line: "#dce1e8",
  muted: "#56657e",
  up: "#0e6b3a",
  warn: "#8a6100",
  warnSoft: "#fdf3dc",
};

const oneLine = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

function SectionTitle({ children }: { children: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
      <div style={{ display: "flex", width: 10, height: 30, background: C.brand, marginRight: 14 }} />
      <div style={{ display: "flex", fontSize: 34, fontWeight: 800, letterSpacing: 2, textTransform: "uppercase", color: C.ink }}>{children}</div>
    </div>
  );
}

function Move({ move }: { move: number | null }) {
  if (move === null || move === 0) {
    return <div style={{ display: "flex", width: 64, justifyContent: "center", fontSize: 30, color: C.muted }}>–</div>;
  }
  const up = move > 0;
  return (
    <div style={{ display: "flex", width: 64, alignItems: "center", justifyContent: "center", color: up ? C.up : C.brand }}>
      <svg width="20" height="16" viewBox="0 0 20 16">
        <polygon points={up ? "10,0 20,16 0,16" : "0,0 20,0 10,16"} fill={up ? C.up : C.brand} />
      </svg>
      <div style={{ display: "flex", fontSize: 28, fontWeight: 700, marginLeft: 6 }}>{Math.abs(move)}</div>
    </div>
  );
}

export function RecapCard({ recap }: { recap: Recap }) {
  const hl = recap.highlights.slice(0, 6);
  const tight = (recap.standings?.length ?? 0) > 6 || recap.results.length > 3;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: C.ground,
        fontFamily: "Barlow Condensed",
        color: C.ink,
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", flexDirection: "column", background: C.ink, padding: "48px 64px 36px", color: "white" }}>
        <div style={{ display: "flex", fontSize: 34, fontWeight: 800, letterSpacing: 4 }}>
          <span>UFL</span>
          <span style={{ color: C.win, marginLeft: 10 }}>FANTASY</span>
          <span style={{ marginLeft: "auto", color: C.inkMuted, fontWeight: 600, letterSpacing: 1 }}>{`${recap.season} SEASON`}</span>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", marginTop: 28 }}>
          <div style={{ display: "flex", fontSize: 132, fontWeight: 800, lineHeight: 0.9, letterSpacing: -1 }}>{`WEEK ${recap.week}`}</div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 800, color: C.win, marginLeft: 22, marginBottom: 8, letterSpacing: 2 }}>RECAP</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", marginTop: 22 }}>
          <div style={{ display: "flex", ...oneLine, fontSize: 40, fontWeight: 600, color: C.inkMuted, maxWidth: 640 }}>{recap.league}</div>
          <div
            style={{
              marginLeft: "auto",
              display: "flex",
              background: C.brand,
              padding: "8px 18px",
              fontSize: 28,
              fontWeight: 800,
              letterSpacing: 2,
              textTransform: "uppercase",
            }}
          >
            {recap.stage}
          </div>
        </div>
      </div>

      {/* Champion / playoff banner */}
      {recap.banner && (
        <div style={{ display: "flex", alignItems: "center", background: C.warnSoft, borderBottom: `4px solid ${C.warn}`, padding: "26px 64px" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 800, color: C.warn, letterSpacing: 2, marginRight: 24 }}>
            {recap.stage.startsWith("Championship") && /win the title/.test(recap.banner) ? "CHAMPION" : "PLAYOFFS"}
          </div>
          <div style={{ display: "flex", ...oneLine, fontSize: 46, fontWeight: 800, color: C.ink, flex: 1 }}>{recap.banner}</div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "34px 64px 0" }}>
        {/* Results */}
        <SectionTitle>Results</SectionTitle>
        <div style={{ display: "flex", flexDirection: "column", background: C.surface, border: `2px solid ${C.line}` }}>
          {recap.results.map((r, i) =>
            tight ? (
              // 7–8 teams: one line per game so the standings still fit.
              <div
                key={i}
                style={{ display: "flex", alignItems: "center", padding: "14px 24px", borderTop: i ? `2px solid ${C.line}` : "none" }}
              >
                <div style={{ display: "flex", ...oneLine, flex: 1, fontSize: 36, fontWeight: 800 }}>{r.winner}</div>
                <div style={{ display: "flex", width: 270, justifyContent: "center", alignItems: "baseline" }}>
                  <div style={{ display: "flex", fontSize: 40, fontWeight: 800, color: r.tie ? C.ink : C.brand }}>{r.winnerPts.toFixed(2)}</div>
                  <div style={{ display: "flex", fontSize: 30, fontWeight: 600, color: C.muted, margin: "0 10px" }}>–</div>
                  <div style={{ display: "flex", fontSize: 34, fontWeight: 600, color: C.muted }}>{r.loserPts.toFixed(2)}</div>
                </div>
                <div style={{ display: "flex", ...oneLine, flex: 1, justifyContent: "flex-end", fontSize: 32, fontWeight: 600, color: C.muted }}>
                  {r.loser}
                </div>
              </div>
            ) : (
              <div
                key={i}
                style={{ display: "flex", alignItems: "center", padding: "18px 26px", borderTop: i ? `2px solid ${C.line}` : "none" }}
              >
                <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center" }}>
                    <div style={{ display: "flex", ...oneLine, fontSize: 40, fontWeight: 800, maxWidth: 700 }}>{r.winner}</div>
                    {!r.tie && <div style={{ display: "flex", fontSize: 24, fontWeight: 800, color: C.brand, marginLeft: 14, letterSpacing: 2 }}>W</div>}
                  </div>
                  <div style={{ display: "flex", ...oneLine, fontSize: 32, fontWeight: 600, color: C.muted, maxWidth: 700 }}>{r.loser}</div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
                  <div style={{ display: "flex", fontSize: 44, fontWeight: 800, color: r.tie ? C.ink : C.brand }}>{r.winnerPts.toFixed(2)}</div>
                  <div style={{ display: "flex", fontSize: 34, fontWeight: 600, color: C.muted }}>{r.loserPts.toFixed(2)}</div>
                </div>
              </div>
            ),
          )}
        </div>

        {/* Highlights */}
        {hl.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 32 }}>
            <SectionTitle>Highlights</SectionTitle>
            <div style={{ display: "flex", flexWrap: "wrap" }}>
              {hl.map((h, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    width: 304,
                    background: i === 0 ? C.ink : C.surface,
                    color: i === 0 ? "white" : C.ink,
                    border: `2px solid ${i === 0 ? C.ink : C.line}`,
                    padding: tight ? "12px 18px" : "16px 18px",
                    marginBottom: 16,
                    marginRight: i % 3 === 2 ? 0 : 20,
                  }}
                >
                  <div style={{ display: "flex", fontSize: 22, fontWeight: 800, letterSpacing: 1.5, textTransform: "uppercase", color: i === 0 ? C.win : C.brand }}>
                    {h.label}
                  </div>
                  <div style={{ display: "flex", fontSize: tight ? 50 : 56, fontWeight: 800, lineHeight: 1.05 }}>{h.big}</div>
                  <div style={{ display: "flex", ...oneLine, fontSize: 30, fontWeight: 700, maxWidth: 266 }}>{h.who}</div>
                  <div style={{ display: "flex", ...oneLine, fontSize: 24, fontWeight: 500, color: i === 0 ? C.inkMuted : C.muted, maxWidth: 266 }}>
                    {h.detail ?? " "}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Standings */}
        {recap.standings && (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 20 }}>
            <SectionTitle>{recap.standingsTitle}</SectionTitle>
            <div style={{ display: "flex", flexDirection: "column", background: C.surface, border: `2px solid ${C.line}` }}>
              {recap.standings.map((s, i) => (
                <div
                  key={s.name + i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    padding: tight ? "7px 22px" : "11px 22px",
                    borderTop: i ? `2px solid ${C.line}` : "none",
                    fontSize: 34,
                  }}
                >
                  <div style={{ display: "flex", width: 54, fontWeight: 800, color: C.muted }}>{String(s.rank)}</div>
                  <div style={{ display: "flex", ...oneLine, flex: 1, fontWeight: 700 }}>{s.name}</div>
                  <div style={{ width: 130, justifyContent: "flex-end", display: "flex", fontWeight: 800 }}>{s.record}</div>
                  <Move move={s.move} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div style={{ display: "flex", alignItems: "center", background: C.ink, color: C.inkMuted, padding: "26px 64px", fontSize: 28, fontWeight: 600 }}>
        <div style={{ display: "flex" }}>ufl-fantasy.vercel.app</div>
        <div style={{ marginLeft: "auto", display: "flex", color: "white", letterSpacing: 2, fontWeight: 800 }}>FINAL</div>
      </div>
    </div>
  );
}
