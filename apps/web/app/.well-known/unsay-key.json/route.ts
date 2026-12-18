// The receipt signing key's public half (BUILD_PROMPT 6.7). Same file as keys/unsay-public.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const dynamic = "force-static";

export function GET() {
  const key = JSON.parse(readFileSync(join(process.cwd(), "..", "..", "keys", "unsay-public.json"), "utf8"));
  return Response.json(key, { headers: { "cache-control": "public, max-age=3600" } });
}
