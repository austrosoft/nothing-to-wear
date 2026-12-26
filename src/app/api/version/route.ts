import { ok } from "@/lib/api";
import { VERSION } from "@/lib/version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `curl http://<host>:3000/api/version` — what is this server actually running? */
export async function GET() {
  // Only the build stamp: the Node version and environment told a stranger
  // what to look up, and nothing of ours reads them (sec-02).
  return ok({ version: VERSION });
}
