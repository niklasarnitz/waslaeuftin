import type { RawProviderMovie } from "@waslaeuftin/cinema-providers/internal/RawProviderMovie";
import type { RawProviderShowing } from "@waslaeuftin/cinema-providers/internal/RawProviderShowing";

export interface ProviderCatalog {
  provider?: string;
  /** Successfully fetched cinemas; stamp freshness only after persistence succeeds. */
  fetchedCinemaIds?: number[];
  /** Source configuration observed at fetch time, checked before a native refresh. */
  cinemaSourceKeys?: Record<number, string>;
  /** Only a validated, complete response may withdraw slots in these half-open windows.
   * Omitted `to` means the source returned its entire future programme.
   * Empty/partial/unrecognised responses must not invent a window.
   */
  completeCinemaPrograms?: { cinemaId: number; from: Date; to?: Date }[];
  /** Tickets missing from the programme that the ticket system itself reports as gone. */
  withdrawnTickets?: { cinemaId: number; providerSessionId: string }[];
  /** Failed venues are excluded from freshness and replacement, but do not discard successes. */
  failedCinemaIds?: number[];
  movies: RawProviderMovie[];
  showings: RawProviderShowing[];
}
