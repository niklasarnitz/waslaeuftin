import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Cinema } from "@waslaeuftin/db";
import {
  get18TicketsOnSale,
  isWebticTicketWithdrawn,
} from "@waslaeuftin/cinema-providers/server";
import { db } from "@waslaeuftin/db/client";

// The rest waits for the next run, so one cinema cannot delay its provider.
const MAX_LOOKUPS = 60;

/** Looks up listed tickets that the cinema's current programme no longer has. */
export const findWithdrawnTickets = async (
  provider: string,
  cinema: Pick<Cinema, "id" | "italyCinemaId">,
  programme: ProviderCatalog["showings"],
  pauseMs: number,
): Promise<NonNullable<ProviderCatalog["withdrawnTickets"]>> => {
  const mapping = cinema.italyCinemaId;
  if ((provider !== "Webtic" && provider !== "18tickets") || !mapping)
    return [];
  const known = new Set(programme.map((row) => row.providerSessionId));
  const missing = (
    await db.showing.findMany({
      where: {
        cinemaId: cinema.id,
        sourceProvider: provider,
        isListed: true,
        dateTime: { gt: new Date() },
        // Webtic's negative IDs are not on sale yet and have no ticket.
        NOT: { providerSessionId: { contains: ":-" } },
      },
      select: { providerFilmId: true, providerSessionId: true, dateTime: true },
      orderBy: { dateTime: "asc" },
    })
  ).filter((row) => !known.has(row.providerSessionId));
  const withdrawn = new Set<string>();
  let lookups = 0;
  for (const { providerFilmId, providerSessionId, dateTime } of missing) {
    if (
      !providerFilmId ||
      known.has(providerSessionId) ||
      withdrawn.has(providerSessionId)
    )
      continue;
    if (lookups++ >= MAX_LOOKUPS) break;
    if (pauseMs) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    try {
      if (provider === "Webtic") {
        if (
          await isWebticTicketWithdrawn(
            providerFilmId,
            providerSessionId,
            dateTime,
          )
        )
          withdrawn.add(providerSessionId);
        continue;
      }
      const onSale = await get18TicketsOnSale(
        mapping,
        providerFilmId,
        providerSessionId,
      );
      // One page answers for all of the film's sessions that day.
      for (const session of onSale) known.add(session);
      if (!known.has(providerSessionId)) withdrawn.add(providerSessionId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      console.warn(
        `[ProviderUpdate] ${provider}, cinema ${cinema.id}: ticket ${providerSessionId} not verified: ${reason.slice(0, 80)}`,
      );
      if (/(?:HTTP |status code )429\b/.test(reason)) break;
    }
  }
  return [...withdrawn].map((providerSessionId) => ({
    cinemaId: cinema.id,
    providerSessionId,
  }));
};
