import { ok } from "@/lib/api";
import { VERSION } from "@/lib/version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `curl http://<host>:3000/api/version` — what is this server actually running? */
export async function GET() {
  return ok({ version: VERSION, node: process.version, env: process.env.NODE_ENV });
}
