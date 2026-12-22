import { loadReceipt } from "@/lib/receipts.ts";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id;
  const r = await loadReceipt(id);
  if (!r) return Response.json({ error: "No such receipt." }, { status: 404 });
  return new Response(JSON.stringify(r, null, 2), {
    headers: { "content-type": "application/json", "content-disposition": `attachment; filename="unsay-receipt-${r.job_id}.json"`, "cache-control": "private, no-store" },
  });
}
