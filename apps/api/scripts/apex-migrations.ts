import "dotenv/config";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { localDatabase } from "./local-database.js";

const { APEX_SSH_HOST: host, APEX_DB_CONTAINER: container } = process.env;
if (
  !host ||
  !/^[a-z0-9][a-z0-9.-]*$/i.test(host) ||
  !container ||
  !/^[a-z0-9]{24}$/.test(container)
) {
  throw new Error(
    "Configure APEX_SSH_HOST and APEX_DB_CONTAINER in apps/api/.env.",
  );
}
const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
const journal: { entries: { tag: string }[] } = JSON.parse(
  readFileSync("drizzle/meta/_journal.json", "utf8"),
);
const expected = migrations.map(({ hash, folderMillis }, i) => {
  if (
    !Number.isSafeInteger(folderMillis) ||
    folderMillis <= (migrations[i - 1]?.folderMillis ?? 0)
  ) {
    throw new Error("Migration timestamps must increase.");
  }
  return `${folderMillis}:${hash}`;
});
const ledger = `SELECT COALESCE(string_agg(COALESCE(created_at::text, 'missing') || ':' || hash, ',' ORDER BY id), '') AS history
                FROM drizzle.__drizzle_migrations`;
// A matching migration ledger alone missed the old workspace/vault index collisions.
const catalog = `SELECT encode(sha256(convert_to(string_agg(item, E'\\n' ORDER BY item COLLATE "C"), 'UTF8')), 'hex') AS signature
  FROM (
    SELECT json_build_array('column', c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
      a.attnotnull, a.attgenerated, a.attidentity, pg_get_expr(d.adbin, d.adrelid))::text AS item
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
      AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT json_build_array('index', pg_get_indexdef(i.indexrelid), i.indisvalid)::text
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid WHERE c.relnamespace = 'public'::regnamespace
    UNION ALL SELECT json_build_array('constraint', conrelid::regclass::text, conname, pg_get_constraintdef(oid), convalidated)::text
    FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  ) definitions`;

async function localSignature(): Promise<string> {
  const local = new pg.Client({
    connectionString: localDatabase(process.env.DATABASE_URL).href,
  });
  await local.connect();
  try {
    if ((await local.query(ledger)).rows[0].history !== expected.join(",")) {
      throw new Error("Apply and test the migrations locally first.");
    }
    const { signature } = (await local.query(catalog)).rows[0];
    if (!/^[0-9a-f]{64}$/.test(signature))
      throw new Error("Invalid local schema signature.");
    return signature;
  } finally {
    await local.end();
  }
}

function apex(input: string) {
  return execFileSync(
    "ssh",
    [
      "-T",
      "-o",
      "StrictHostKeyChecking=yes",
      "-o",
      "ConnectTimeout=10",
      host!,
      `docker exec -i ${container} psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d memcontext`,
    ],
    { input, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] },
  ).trim();
}

const [current, before] = apex(
  `BEGIN READ ONLY; SET LOCAL ROLE memcontext_owner; ${ledger}; ${catalog}; COMMIT;`,
).split("\n");
if (!/^[0-9a-f]{64}$/.test(before))
  throw new Error("Could not inspect the Apex schema.");
const count = current.split(",").length;
if (
  count < 13 ||
  count > expected.length ||
  expected.slice(0, count).join(",") !== current
) {
  throw new Error(
    "Apex migration history differs from the checkout. Refusing to proceed.",
  );
}
const pending = migrations.slice(count);
console.log(`Apex: ${count} verified migrations, ${pending.length} pending.`);
if (!pending.length) {
  if (before !== (await localSignature()))
    throw new Error(
      "Local and Apex schemas differ despite matching migration history.",
    );
  console.log("Local and Apex columns, indexes and constraints match.");
  process.exit(0);
}

const token = createHash("sha256")
  .update(`${host}/${container}/${current}/${before}/${expected.join(",")}`)
  .digest("hex")
  .slice(0, 12);
for (const { tag } of journal.entries.slice(count))
  console.log(`  drizzle/${tag}.sql`);
if (process.argv[2] !== "migrate" || process.argv[3] !== `--apply=${token}`) {
  console.log(
    `After local testing, SQL review and backup verification: pnpm db:prod:migrate --apply=${token}`,
  );
  process.exit(process.argv[2] === "status" ? 0 : 1);
}

const after = await localSignature();

// Execute SQL inside a transaction, never as psql meta-commands. Reject a concurrent migration.
const statements = pending.map(({ sql, folderMillis, hash }) => {
  const commands = sql
    .filter((part) => part.trim())
    .map((part) => {
      const encoded = Buffer.from(part).toString("base64");
      return `EXECUTE convert_from(decode('${encoded}', 'base64'), 'UTF8');`;
    });
  return `${commands.join("\n")}
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', ${folderMillis});`;
});
apex(`
  BEGIN;
  SET LOCAL ROLE memcontext_owner;
  SET LOCAL lock_timeout = '5s';
  SET LOCAL statement_timeout = '2min';
  LOCK TABLE drizzle.__drizzle_migrations IN EXCLUSIVE MODE;
  DO $migrate$
  BEGIN
    IF (${ledger}) <> '${current}' THEN RAISE EXCEPTION 'Apex history changed'; END IF;
    IF (${catalog}) IS DISTINCT FROM '${before}' THEN RAISE EXCEPTION 'Apex schema changed'; END IF;
    ${statements.join("\n")}
    IF (${ledger}) <> '${expected.join(",")}' THEN RAISE EXCEPTION 'Invalid resulting history'; END IF;
    IF (${catalog}) IS DISTINCT FROM '${after}' THEN RAISE EXCEPTION 'Result differs from local schema'; END IF;
  END $migrate$;
  COMMIT;
`);
console.log(`Applied ${pending.length} migration(s) on Apex.`);
