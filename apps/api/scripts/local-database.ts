export function localDatabase(value: string | undefined): URL {
  if (
    process.env.NODE_ENV === "production" ||
    !value ||
    !/^postgresql:\/\/memcontext_dev:[a-f0-9]{64}@127\.0\.0\.1:55438\/memcontext_dev$/.test(
      value,
    )
  ) {
    throw new Error(
      "Expected the MemContext local database. Check apps/api/.env and run pnpm db:up.",
    );
  }
  return new URL(value);
}
