# UFL starting QBs (data only, never merge)

The app reads `starters/<season>-week-<n>.json` from this branch (`src/lib/starters.ts` on `main`).
A scheduled Claude task writes one file per week from news reports. Only name a starter when a source
says so; leave the team out otherwise and the app projects its QBs the usual way.

    {
      "season": 2027, "week": 1, "checked": "2027-03-26T19:20:00Z",
      "starters": [
        { "team": "ORL", "qb": "First Last", "source": "https://...", "note": "Coach named him Thursday" }
      ]
    }

Team codes: CLB COL DAL DC LOU ORL RI STL. One row per team.
