import { recorded, status } from "@/lib/demo.ts";

export async function GET() {
  const r = recorded();
  return Response.json({ ...status(), recorded: r }, { headers: { "cache-control": "no-store" } });
}
