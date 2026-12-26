import { expect, test } from "bun:test";

import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";

test("production queue spaces request starts and respects concurrency", async () => {
  const starts: number[] = [];
  let active = 0;
  let maximumActive = 0;
  const queue = new RateLimitedQueue(2, 20);
  await Promise.all(
    Array.from({ length: 4 }, () =>
      queue.run(async () => {
        starts.push(performance.now());
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await Bun.sleep(35);
        active -= 1;
      }),
    ),
  );
  expect(maximumActive).toBeLessThanOrEqual(2);
  expect(starts).toHaveLength(4);
  for (let index = 1; index < starts.length; index += 1) {
    // Allow timer rounding, but reject an unthrottled queue.
    expect(starts[index]! - starts[index - 1]!).toBeGreaterThanOrEqual(15);
  }
});

test("a rejected request releases its queue slot", async () => {
  const queue = new RateLimitedQueue(1, 0);
  await expect(
    queue.run(async () => {
      throw new Error("fixture failure");
    }),
  ).rejects.toThrow("fixture failure");
  expect(await queue.run(async () => "next")).toBe("next");
});
