import { analyticsRouter } from "@waslaeuftin/api/internal/router/analytics";
import { cinemaRouter } from "@waslaeuftin/api/internal/router/cinema";
import { citiesRouter } from "@waslaeuftin/api/internal/router/cities";
import { devicesRouter } from "@waslaeuftin/api/internal/router/devices";
import { githubRouter } from "@waslaeuftin/api/internal/router/github";
import { pollsRouter } from "@waslaeuftin/api/internal/router/polls";
import {
  createCallerFactory,
  createTRPCRouter,
} from "@waslaeuftin/api/internal/trpc";

export const appRouter = createTRPCRouter({
  analytics: analyticsRouter,
  cities: citiesRouter,
  github: githubRouter,
  polls: pollsRouter,
  cinemas: cinemaRouter,
  devices: devicesRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
