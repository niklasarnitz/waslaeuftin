import type { MovieIdentityEvidence } from "@waslaeuftin/validators";

// ─── Public API ─────────────────────────────────────────────────────────────

export interface RawProviderShowing {
  cinemaId: number;
  movieName: string;
  dateTime: Date;
  bookingUrl?: string | null;
  /**
   * The ticket link could not be built this time. Keep the link stored for this
   * session if it ends with this ticket reference.
   */
  keepBookingUrlSuffix?: string;
  showingAdditionalData?: string[] | null;
  provider?: string;
  providerFilmId?: string;
  providerSessionId?: string;
  evidence?: MovieIdentityEvidence;
  sourceMetadata?: Record<string, unknown>;
}
