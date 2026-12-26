import { TRPCError } from "@trpc/server";
import { Octokit } from "octokit";

import {
  createTRPCRouter,
  publicProcedure,
} from "@waslaeuftin/api/internal/trpc";
import { RequestCinemaSchema } from "@waslaeuftin/validators";

// Include pending requests in both limits. A global ceiling also bounds the
// queue if a proxy supplies no reliable client address.
const requests: {
  key: string;
  ip?: string;
  at: number;
  result: Promise<{ number: number; url: string }>;
}[] = [];

export const githubRouter = createTRPCRouter({
  requestMovie: publicProcedure
    .input(RequestCinemaSchema)
    .mutation(async ({ input, ctx }) => {
      if (process.env.GITHUB_TOKEN) {
        const now = Date.now();
        while (requests[0] && requests[0].at <= now - 3600000) requests.shift();
        const key = JSON.stringify([
          input.cinemaName,
          input.city,
        ]).toLowerCase();
        const previous = requests.find((request) => request.key === key);
        if (previous) return previous.result;
        if (
          requests.length >= 30 ||
          (ctx.ip &&
            requests.filter((request) => request.ip === ctx.ip).length >= 3)
        )
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Bitte versuche es später erneut.",
          });
        const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

        const result = octokit.rest.issues
          .create({
            request: { signal: AbortSignal.timeout(10000) },
            owner: "niklasarnitz",
            repo: "waslaeuftin",
            title: `Kino Request: ${input.cinemaName} in ${input.city}`,
            body: `- Kino Name: ${input.cinemaName}\n- Stadt: ${input.city}\n- Homepage: ${input.cinemaHomepageUrl}\n- Datum: ${new Date().toISOString()}`,
            labels: ["Kino Wunsch"],
          })
          .then(({ data }) => ({ number: data.number, url: data.html_url }))
          .catch(() => {
            // Failures count towards the quota but may be retried.
            const failed = requests.find(
              (request) => request.result === result,
            );
            if (failed) failed.key = "";
            throw new TRPCError({
              code: "BAD_GATEWAY",
              message: "Kinowunsch konnte nicht gesendet werden.",
            });
          });
        requests.push({ key, ip: ctx.ip, at: now, result });
        return result;
      }

      return null;
    }),
});
