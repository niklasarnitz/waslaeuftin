import { fetchUpcomingMovies } from "@waslaeuftin/api/internal/tmdb";
import {
  createTRPCRouter,
  publicProcedure,
} from "@waslaeuftin/api/internal/trpc";
import {
  AddReminderInputSchema,
  GetRemindersInputSchema,
  RegisterDeviceInputSchema,
  RemoveReminderInputSchema,
  ReportNearbyCinemasInputSchema,
  UpcomingMoviesInputSchema,
} from "@waslaeuftin/validators";

export const devicesRouter = createTRPCRouter({
  // Anonymous device registration / heartbeat. The push token is optional so
  // the device can register even before notification permission is granted.
  registerDevice: publicProcedure
    .input(RegisterDeviceInputSchema)
    .mutation(async ({ input, ctx }) => {
      await ctx.db.device.upsert({
        where: { id: input.deviceId },
        create: {
          id: input.deviceId,
          expoPushToken: input.expoPushToken,
          country: input.country,
        },
        update: {
          expoPushToken: input.expoPushToken,
          country: input.country,
          lastSeenAt: new Date(),
        },
      });
      return { ok: true };
    }),

  // Replace the current radius, never accumulate historical locations.
  // Omitted favorites preserve the last explicit selection for older clients.
  reportNearbyCinemas: publicProcedure
    .input(ReportNearbyCinemasInputSchema)
    .mutation(async ({ input, ctx }) => {
      const now = new Date();
      await ctx.db.$transaction(async (tx) => {
        // The device write serializes concurrent replacements on the same ID.
        await tx.device.upsert({
          where: { id: input.deviceId },
          create: { id: input.deviceId },
          update: { lastSeenAt: now },
        });
        const favoriteIds =
          input.favoriteCinemaIds ??
          (
            await tx.deviceCinemaPopularity.findMany({
              where: { deviceId: input.deviceId, isFavorite: true },
              select: { cinemaId: true },
            })
          ).map((row) => row.cinemaId);
        const known = await tx.cinema.findMany({
          where: {
            id: {
              in: [...input.cinemaIds, ...favoriteIds],
            },
          },
          select: { id: true },
        });
        const nearby = new Set(input.cinemaIds);
        const favorites = new Set(favoriteIds);
        await tx.deviceCinemaPopularity.deleteMany({
          where: { deviceId: input.deviceId },
        });
        await tx.deviceCinemaPopularity.createMany({
          data: known.map(({ id: cinemaId }) => ({
            deviceId: input.deviceId,
            cinemaId,
            lastSeenAt: now,
            isNearby: nearby.has(cinemaId),
            isFavorite: favorites.has(cinemaId),
          })),
        });
      });
      return { ok: true };
    }),

  addReminder: publicProcedure
    .input(AddReminderInputSchema)
    .mutation(async ({ input, ctx }) => {
      await ctx.db.device.upsert({
        where: { id: input.deviceId },
        create: { id: input.deviceId },
        update: { lastSeenAt: new Date() },
      });

      const reminder = await ctx.db.reminder.upsert({
        where: {
          deviceId_tmdbMovieId: {
            deviceId: input.deviceId,
            tmdbMovieId: input.tmdbMovieId,
          },
        },
        create: {
          deviceId: input.deviceId,
          tmdbMovieId: input.tmdbMovieId,
          title: input.title,
          posterPath: input.posterPath,
        },
        update: { title: input.title, posterPath: input.posterPath },
      });

      return reminder;
    }),

  removeReminder: publicProcedure
    .input(RemoveReminderInputSchema)
    .mutation(async ({ input, ctx }) => {
      await ctx.db.reminder.deleteMany({
        where: { deviceId: input.deviceId, tmdbMovieId: input.tmdbMovieId },
      });
      return { ok: true };
    }),

  getReminders: publicProcedure
    .input(GetRemindersInputSchema)
    .query(async ({ input, ctx }) => {
      return ctx.db.reminder.findMany({
        where: { deviceId: input.deviceId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          deviceId: true,
          tmdbMovieId: true,
          title: true,
          posterPath: true,
          createdAt: true,
          notifiedAt: true,
          deliveryState: true,
        },
      });
    }),

  getUpcomingMovies: publicProcedure
    .input(UpcomingMoviesInputSchema)
    .query(async ({ input }) => {
      return fetchUpcomingMovies(input.region ?? "DE");
    }),
});
