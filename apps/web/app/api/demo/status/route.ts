import { recorded, status } from "@/lib/demo.ts";

export async function GET() {
  const r = await recorded();
  return Response.json({ ...(await status()), recorded: r }, { headers: { "cache-control": "no-store" } });
}
