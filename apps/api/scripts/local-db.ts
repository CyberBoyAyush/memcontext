import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "dotenv";
import pg from "pg";
import { localDatabase } from "./local-database.js";

const action = process.argv[2];
const file = readFileSync(".env", "utf8");
let value = parse(file).DATABASE_URL;
if (process.env.DATABASE_URL && process.env.DATABASE_URL !== value) {
  throw new Error(
    "Unset the shell DATABASE_URL first. Local credentials belong in apps/api/.env.",
  );
}
if (!value && action === "up") {
  const password = randomBytes(32).toString("hex");
  value = `postgresql://memcontext_dev:${password}@127.0.0.1:55438/memcontext_dev`;
  localDatabase(value);
  const line = `DATABASE_URL=${value}`;
  const key = /^[ \t]*DATABASE_URL[ \t]*=.*$/m;
  chmodSync(".env", 0o600);
  writeFileSync(
    ".env",
    key.test(file) ? file.replace(key, line) : `${file}\n${line}\n`,
    { mode: 0o600 },
  );
}
const url = localDatabase(value);
function compose(...args: string[]) {
  execFileSync(
    "docker",
    ["compose", "--env-file", "/dev/null", "-f", "compose.dev.yaml", ...args],
    {
      env: { ...process.env, MEMCONTEXT_DEV_PASSWORD: url.password },
      stdio: "inherit",
    },
  );
}

if (action === "stop") {
  compose("stop");
} else if (action === "shell") {
  compose(
    "exec",
    "postgres",
    "psql",
    "-U",
    "memcontext_dev",
    "-d",
    "memcontext_dev",
  );
} else if (action === "up") {
  compose("up", "-d", "--wait");
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    // Migration 0000 alters existing tables; bootstrap only a completely empty database.
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(55438)");
    const { rows } = await client.query(`
      SELECT to_regclass('drizzle.__drizzle_migrations') AS journal,
             EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') AS populated`);
    if (!rows[0].journal) {
      if (rows[0].populated)
        throw new Error(
          "Existing database without a journal. Refusing to overwrite it.",
        );
      await client.query(readFileSync("scripts/baseline-0012.sql", "utf8"));
    }
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
  execFileSync("pnpm", ["db:migrate"], { stdio: "inherit" });
} else {
  throw new Error("Use up, stop or shell.");
}
