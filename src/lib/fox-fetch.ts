import "server-only";
import { parseFoxPlays, type FoxPlays } from "@/lib/fox-plays";
import { foxBoxScoreUrl, foxPlaysUrl, parseFoxBoxScore, type FoxBoxScore } from "@/lib/foxsports";

const FOX_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.9",
};

export async function foxHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: FOX_HEADERS, signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error(`Fox Sports answered ${res.status}`);
  return res.text();
}

/** One game's box score plus its play-by-play. The second page is a bonus: null if it won't load. */
export async function foxGame(path: string): Promise<{ box: FoxBoxScore; pbp: FoxPlays | null }> {
  const box = parseFoxBoxScore(await foxHtml(foxBoxScoreUrl(path)));
  if (!box.sections.length) return { box, pbp: null };
  try {
    return { box, pbp: parseFoxPlays(await foxHtml(foxPlaysUrl(path))) };
  } catch {
    return { box, pbp: null };
  }
}
