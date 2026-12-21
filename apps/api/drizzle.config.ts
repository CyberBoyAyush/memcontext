import "dotenv/config";
import { defineConfig } from "drizzle-kit";
import { localDatabase } from "./scripts/local-database.ts";

const url = localDatabase(process.env.DATABASE_URL);

export default defineConfig({
  schema: ["./src/db/schema.ts", "./src/db/auth-schema.ts"],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: url.href,
  },
  verbose: true,
  strict: true,
});
