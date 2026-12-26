import {
  createTRPCRouter,
  publicProcedure,
} from "@waslaeuftin/api/internal/trpc";
import { trackMobileEvent } from "@waslaeuftin/api/internal/umami";
import { MobileAnalyticsEventInputSchema } from "@waslaeuftin/validators";

export const analyticsRouter = createTRPCRouter({
  trackMobileEvent: publicProcedure
    .input(MobileAnalyticsEventInputSchema)
    .mutation(({ input, ctx }) => {
      if (ctx.headers.get("x-trpc-source") !== "expo-react") {
        return { ok: true };
      }

      void trackMobileEvent(input, ctx.ip).catch(() => undefined);
      return { ok: true };
    }),
});
