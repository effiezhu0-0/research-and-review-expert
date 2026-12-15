import { researchEnv, ensureResearchSchema } from "../research/store";
import { tokenHash } from "../research/identity";

export const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function workerSchema() {
  await ensureResearchSchema();
  const { DB } = researchEnv();
  await DB.batch([
    DB.prepare(`CREATE TABLE IF NOT EXISTS worker_connect_codes (code_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL, owner_name TEXT NOT NULL, expires_at INTEGER NOT NULL)`),
    DB.prepare(`CREATE TABLE IF NOT EXISTS worker_connection (owner_id TEXT PRIMARY KEY, worker_id TEXT NOT NULL, last_seen INTEGER, chrome_ready INTEGER DEFAULT 0, ai_state TEXT DEFAULT 'unconfigured', busy INTEGER DEFAULT 0, config_cipher TEXT, config_version TEXT, ack_version TEXT)`),
  ]);
  return DB;
}
export async function workerAuth(request: Request) {
  const ownerId = request.headers.get("x-worker-owner");
  const token = request.headers.get("x-worker-token");
  if (!ownerId || !token) return null;
  const DB = await workerSchema();
  const pair = await DB.prepare("SELECT token_hash, owner_name FROM research_worker_pairs WHERE owner_id = ?").bind(ownerId).first<{token_hash: string; owner_name: string}>();
  if (!pair || pair.token_hash !== await tokenHash(token)) return null;
  return { id: ownerId, name: pair.owner_name };
}
