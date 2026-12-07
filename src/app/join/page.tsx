import { ActionForm } from "@/components/action-form";
import { BackLink, Card, H1, Page, btn, input, label } from "@/components/ui";
import { joinLeague } from "../leagues/actions";

export default function JoinPage() {
  return (
    <Page>
      <BackLink href="/">Your leagues</BackLink>
      <H1 sub="Enter the 6-character code your commissioner sent you.">Join a league</H1>
      <Card>
        <ActionForm action={joinLeague} submitLabel="Join league" buttonClassName={btn}>
          <div>
            <label className={label} htmlFor="code">
              Invite code
            </label>
            <input
              id="code"
              name="code"
              required
              maxLength={6}
              autoCapitalize="characters"
              autoComplete="off"
              className={`${input} font-mono uppercase tracking-widest`}
              placeholder="ABC234"
            />
          </div>
          <div>
            <label className={label} htmlFor="team_name">
              Your team name
            </label>
            <input id="team_name" name="team_name" required minLength={2} maxLength={40} className={input} />
          </div>
        </ActionForm>
      </Card>
    </Page>
  );
}
