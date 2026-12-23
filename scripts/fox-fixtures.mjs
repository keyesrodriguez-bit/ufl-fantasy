// Downloads Fox Sports UFL pages and saves trimmed copies as parser test fixtures.
// Usage: node scripts/fox-fixtures.mjs <outDir> <path> [<path> …]   (paths start with /ufl/)
// Trimming keeps tags, class/href/colspan and text; drops scripts, styles, svg and other attributes.
import { mkdirSync, writeFileSync } from "node:fs";

const [out, ...paths] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function trim(html) {
  const main = html.match(/<body[\s\S]*<\/body>/i)?.[0] ?? html;
  const title = html.match(/<title>[^<]*<\/title>/)?.[0] ?? "";
  return (title + "\n" + main)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(\w+)([^>]*)>/g, (_m, tag, attrs) => {
      const keep = [...attrs.matchAll(/\s(href|class|colspan)="([^"]*)"/g)].map((a) => ` ${a[1]}="${a[2]}"`).join("");
      return `<${tag}${keep}>`;
    })
    .replace(/\s+/g, " ")
    .replace(/> </g, ">\n<");
}

for (const p of paths) {
  await new Promise((r) => setTimeout(r, 3000)); // Fox answers 406 when pages are read too fast
  const res = await fetch(`https://www.foxsports.com${p}`, { headers: { "User-Agent": UA, Accept: "text/html" } });
  const html = await res.text();
  const name = (p.match(/boxscore-(\d+)/)?.[1] ? `fox-${p.includes("tab=playbyplay") ? "pbp" : "boxscore"}-${p.match(/boxscore-(\d+)/)[1]}` : `fox-scores-${p.match(/seasonType=(\w+)/)?.[1]}-wk${p.match(/week=(\d+)/)?.[1]}`) + ".html";
  writeFileSync(`${out}/${name}`, trim(html));
  console.log(res.status, html.length, "→", name, (html.match(/<table/g) ?? []).length, "tables");
}
