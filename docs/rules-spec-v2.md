# UFL Fantasy — League Rules Spec (v0.2)

Redraft, head-to-head, 4–8 teams. Everything below lives in each league's `settings` / `scoring` JSON so it can be tweaked without code changes.

**Changes from v0.1:** individual QBs and kickers (no team units except DST) · roster max 1 QB / 1 K / 1 DST · bench fixed at 4 · overtime shootout conversions count · free agency runs on standings-based waivers (changed Dec 22, 2026: see section 4).

---

## 1. Season calendar (2027)

| UFL | Fantasy |
|---|---|
| Regular season: 10 weeks, Mar 26 → May 30 | Weeks 1–8 = fantasy regular season |
| | Weeks 9–10 = fantasy playoffs |
| UFL playoffs (Jun 5–6) + title (Jun 12–13) | **Not used** — too few games/players |

**Playoffs**
- 6–8 teams: top 4 → semis (Wk 9), final (Wk 10)
- 4–5 teams: top 2 → final scored on Wk 9 + Wk 10 combined
- Seeding tiebreaker: total points for

**Draft timing:** final UFL rosters are set only days before kickoff (Mar 23 in 2026). Plan to draft **after final cuts, the week of Mar 22–25, 2027**.

---

## 2. Roster

All players are drafted individually. **DST is the only team unit** (e.g. "Orlando Storm DST").

| Slot | Count | Eligible |
|---|---|---|
| QB | 1 | QB |
| RB | 1 | RB |
| WR | 2 | WR |
| TE | 1 | TE |
| FLEX | 1 | RB / WR / TE |
| K | 1 | K |
| DST | 1 | Team DST |
| Bench | 4 | Any (within the roster max) |

**Roster max per position: QB 1, RB 4, WR 5, TE 3, K 1, DST 1** — all league sizes. No byes in the UFL, so no backup QB/K/DST is needed. If your QB or K gets hurt, drop him and add a replacement. (Limits updated Dec 7, 2026.)

Total roster: 12 players.

---

## 3. Scoring (half-PPR default)

**Offense (QB/RB/WR/TE)**

| Stat | Points |
|---|---|
| Passing yards | 0.04 / yd (1 per 25) |
| Passing TD | 4 |
| Interception thrown | −2 |
| Rushing / receiving yards | 0.1 / yd |
| Rushing / receiving TD | 6 |
| Reception | 0.5 |
| Fumble lost | −2 |
| 2-pt conversion (pass, rush, or catch) | 2 |
| 3-pt conversion (pass, rush, or catch) — UFL rule | 3 |

**Kicker**

| Stat | Points |
|---|---|
| PAT kick made (UFL 1-pt = 33-yd kick) | 1 |
| PAT kick missed | −1 |
| FG 0–39 | 3 |
| FG 40–49 | 4 |
| FG 50–59 | 5 |
| FG 60+ (worth 4 real pts in UFL) | 7 |
| FG missed | −1 |

**Team DST**

| Stat | Points |
|---|---|
| Sack | 1 |
| Interception / fumble recovery | 2 |
| Defensive or return TD | 6 |
| Safety / blocked kick | 2 |
| Points allowed 0 / 1–6 / 7–13 / 14–20 / 21–27 / 28–34 / 35+ | 10 / 7 / 4 / 1 / 0 / −1 / −4 |

**Overtime shootout:** played under normal UFL shootout rules. Every successful shootout conversion counts as a **2-pt conversion (2 pts)** for the players involved, same as in regulation. DST points allowed = official final score, overtime included.

---

## 4. Free agents and waivers (updated Dec 22, 2026)

- **Free agents** (haven't played this week, not dropped by another team in the last 24 hours) are added right away, first come, first served.
- **Waivers** cover players whose game has kicked off (until Wednesday's run) and players another team dropped in the last 24 hours (until the 24 hours are up). **Worst team in the standings picks first.**

- **Priority order:** reverse standings (worst record first). Tiebreaker: fewer total points for gets higher priority. Week 1 uses reverse draft order.
- **Priority is fixed for the week.** Winning a claim does *not* send you to the back; it only changes when standings update after each week is finalized.
- **Claims:** submit as many as you want, ranked, each with an optional player to drop.
- **Processing runs:** Wed at 9 AM ET, or as soon as the week is finalized if that's later. Claims on dropped players run when their 24 hours are up. Each run goes in rounds: in round 1, every team in priority order gets its top valid claim; round 2 repeats with the next claims; and so on until no claims are left.
- **Invalid claims are skipped:** for example, a claim that would put you over a position max (QB 1, RB 4, WR 5, TE 3, K 1, DST 1) or over 12 players without a drop.
- **Locks:** players whose game has kicked off can't be dropped until the week is final, and can only be added with a waiver claim.

---

## 5. Weekly operations

- **Lineup lock:** each player locks at his own game's kickoff.
- **Trades (v1):** agreed in the group chat, commissioner executes them in the app.
- **Stats:** admin enters box scores after each UFL week (Mon/Tue). Scores and standings finalize when the admin marks the week complete, and that sets the next week's waiver order.

---

## 6. Open items to re-check

- [ ] 2027 UFL rules (usually released ~late Feb). PAT, OT, and FG rules changed for 2026 and may change again.
- [ ] 2027 team list. Two replacement markets (Colorado, Rhode Island) are announced; confirm the final 8 teams and names.
- [ ] 2027 schedule (expected ~late January).
