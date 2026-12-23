import { readFileSync } from "node:fs";
import pg from "pg";
import { parseConfig } from "./config.js";

const pool = new pg.Pool({ connectionString: parseConfig(process.env).databaseUrl });
for (const file of ["001_retry_queue.sql", "002_dead_letter.sql"]) {
  await pool.query(readFileSync(new URL(`../sql/${file}`, import.meta.url), "utf-8"));
  console.log(`applied ${file}`);
}
await pool.end();
