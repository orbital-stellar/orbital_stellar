import { PostgresDeadLetterStore } from "@orbital-stellar/pulse-webhooks";
import pg from "pg";
import { parseConfig } from "./config.js";

const config = parseConfig(process.env);
const pool = new pg.Pool({ connectionString: config.databaseUrl });
const rows = await new PostgresDeadLetterStore(pool).list({ url: config.failingUrl });
console.log(`${rows.length} dead letter(s) for ${config.failingUrl}`);
for (const r of rows) console.log(`  #${r.id} attempts=${r.attempts} ${r.failedAt} ${r.error}`);
await pool.end();
