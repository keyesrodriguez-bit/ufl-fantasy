import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, Page, btn, input, label } from "@/components/ui";
import { createLeague } from "../actions";

export default function NewLeaguePage() {
  return (
    <Page>
      <BackLink href="/">Your leagues</BackLink>
      <H1 sub="You'll be the commissioner. You get an invite code to send your friends.">Create a league</H1>
      <Card>
        <ActionForm action={createLeague} submitLabel="Create league" buttonClassName={btn}>
          <div>
            <label className={label} htmlFor="name">
              League name
            </label>
            <input id="name" name="name" required minLength={2} maxLength={40} className={input} placeholder="Spring Ball 2027" />
          </div>
          <div>
            <label className={label} htmlFor="team_name">
              Your team name
            </label>
            <input id="team_name" name="team_name" required minLength={2} maxLength={40} className={input} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="season">
                Season
              </label>
              <select id="season" name="season" className={input} defaultValue="2026">
                <option value="2026">2026 (dry run / testing)</option>
                <option value="2027">2027 (real season)</option>
              </select>
            </div>
            <div>
              <label className={label} htmlFor="max_teams">
                Teams
              </label>
              <select id="max_teams" name="max_teams" className={input} defaultValue="8">
                {[4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} teams
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="text-xs text-zinc-500">
            2026 leagues use the test player pool so you can try a full draft now. 2027 leagues will use real rosters
            once the UFL sets them in late March.
          </p>
        </ActionForm>
      </Card>
    </Page>
  );
}
