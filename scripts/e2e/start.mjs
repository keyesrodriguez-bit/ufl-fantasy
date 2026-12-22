// Runs the whole app locally with no Supabase: throwaway Postgres + every migration + demo league,
// PostgREST for the data API, and a stub for sign-in (any password works).
//   DATABASE_URL=postgresql://postgres@localhost:5432/postgres POSTGREST=/path/to/postgrest node scripts/e2e/start.mjs
// Then open http://localhost:3000 and sign in as keyes@demo.test (commissioner + admin) or friend@demo.test.
// PostgREST binary: github.com/PostgREST/postgrest/releases. Ctrl+C stops everything.
import { createHmac } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { loadFullDb, psql } from "../sql-full.mjs";

const SECRET = "local-e2e-secret-that-is-32-characters-long";
const [GATE, REST, APP] = [54321, 54322, 3000];
const db = loadFullDb(process.env.DATABASE_URL, "ufl_e2e"); // refuses Supabase URLs
psql(db, readFileSync(new URL("./seed.sql", import.meta.url), "utf8"));

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${GATE}`,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local-e2e",
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`;
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};
const userFor = (where) => {
  const out = execFileSync("psql", [db, "-qAtX", "-v", `v=${where.value}`, "-f", "-"], {
    input: `select id || ' ' || email from auth.users where ${where.col}::text = :'v';`,
    encoding: "utf8",
  }).trim();
  if (!out) return null;
  const [id, email] = out.split(" ");
  return { id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
};

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const json = (code, o) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(o));
    if (req.url.startsWith("/auth/v1/token")) {
      const { email, refresh_token } = JSON.parse(body.toString() || "{}");
      const user = userFor(refresh_token ? { col: "id", value: refresh_token } : { col: "email", value: email });
      if (!user) return json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      const exp = Math.floor(Date.now() / 1000) + 86400;
      return json(200, { access_token: jwt({ sub: user.id, email: user.email, role: "authenticated", exp }), token_type: "bearer", expires_in: 86400, expires_at: exp, refresh_token: user.id, user });
    }
    if (req.url.startsWith("/auth/v1/user")) {
      const claims = JSON.parse(Buffer.from((req.headers.authorization ?? "").split(".")[1] ?? "", "base64url").toString() || "{}");
      const user = claims.sub && userFor({ col: "id", value: claims.sub });
      return user ? json(200, user) : json(401, { msg: "not signed in" });
    }
    if (!req.url.startsWith("/rest/v1")) return json(200, {});
    const headers = { ...req.headers, host: `localhost:${REST}` };
    if (!/^Bearer .+\..+\./.test(headers.authorization ?? "")) delete headers.authorization;
    const up = http.request({ port: REST, method: req.method, path: req.url.slice("/rest/v1".length), headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", (e) => json(502, { message: String(e) }));
    up.end(body);
  })
  .listen(GATE);

const kids = [
  spawn(process.env.POSTGREST ?? "postgrest", [], {
    stdio: "inherit",
    env: { ...process.env, PGRST_DB_URI: db, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(REST), PGRST_DB_MAX_ROWS: "1000" },
  }),
];
if (!process.argv.includes("--no-build")) execFileSync("npx", ["next", "build"], { stdio: "inherit", env });
kids.push(spawn("npx", ["next", "start", "-p", String(APP)], { stdio: "inherit", env }));
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => (kids.forEach((k) => k.kill()), process.exit()));
