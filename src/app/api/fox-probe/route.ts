import { type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth";

/**
 * TEMPORARY (Fox box-score import, step 1). Admin only.
 *   /api/fox-probe?id=90            → can Vercel download Fox's page? status, size, tables found
 *   /api/fox-probe?id=90&raw=1      → the page trimmed to text-ish HTML (for test fixtures)
 *   /api/fox-probe?path=/ufl/scores?seasonType=reg%26week=1&raw=1 → any foxsports.com/ufl path
 * Removed again before merging to main.
 */
export async function GET(request: NextRequest) {
  const me = await getProfile();
  if (!me?.is_admin) return new Response("Not found", { status: 404 });

  const q = request.nextUrl.searchParams;
  const id = q.get("id");
  const path = q.get("path");
  let url: string;
  if (id && /^\d{1,5}$/.test(id)) url = `https://www.foxsports.com/ufl/game-boxscore-${id}?tab=boxscore`;
  else if (path && path.startsWith("/ufl/")) url = `https://www.foxsports.com${path}`;
  else return Response.json({ error: "id or /ufl/ path required" }, { status: 400 });

  const started = Date.now();
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
  } catch (e) {
    return Response.json({ url, ok: false, error: String(e), ms: Date.now() - started });
  }
  const html = await res.text();
  if (q.get("raw")) return new Response(trim(html), { headers: { "content-type": "text/plain; charset=utf-8" } });

  return Response.json({
    url,
    finalUrl: res.url,
    status: res.status,
    ms: Date.now() - started,
    bytes: html.length,
    tables: (html.match(/<table/g) ?? []).length,
    hasTgt: />\s*TGT\s*</.test(html),
    hasPassing: /PASSING/i.test(html),
    title: html.match(/<title>([^<]*)<\/title>/)?.[1] ?? null,
    server: res.headers.get("server"),
  });
}

/** Drop scripts, styles, svg, comments and most attributes so the page is small enough to copy. */
function trim(html: string) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head)[\s\S]*?<\/\1>/i, (h) => (h.match(/<title>[^<]*<\/title>/)?.[0] ?? ""))
    .replace(/<(\w+)([^>]*)>/g, (_m, tag: string, attrs: string) => {
      const keep = [...attrs.matchAll(/\s(href|class|colspan)="([^"]*)"/g)].map((a) => ` ${a[1]}="${a[2]}"`).join("");
      return `<${tag}${keep}>`;
    })
    .replace(/\s+/g, " ")
    .replace(/> </g, ">\n<");
}
