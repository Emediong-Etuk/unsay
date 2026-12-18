// Request limits per key (session or IP), in memory (BUILD_PROMPT 7).
const g = globalThis as unknown as { __unsayLimits?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__unsayLimits ??= new Map<string, number[]>());

export function allow(key: string, max: number, windowMs: number): boolean {
  const t = Date.now();
  const list = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
  if (list.length >= max) { hits.set(key, list); return false; }
  list.push(t);
  hits.set(key, list);
  return true;
}

export const ipOf = (req: Request) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
export const tooMany = () => Response.json({ error: "Too many requests. Please wait a minute." }, { status: 429 });
