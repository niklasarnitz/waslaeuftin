import { db } from "@waslaeuftin/db/client";
import { invalidBookingUrlsQuery } from "@waslaeuftin/scripts/audit-queries";

async function main() {
  const result = await db.$queryRaw<{ provider: string; count: number }[]>(
    invalidBookingUrlsQuery,
  );

  console.table(result);
}

main()
  .catch((err) => {
    console.error("Error running query:", err);
    process.exit(1);
  })
  .finally(() => process.exit());
