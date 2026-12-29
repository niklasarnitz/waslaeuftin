import type { MovieIdentityEvidence } from "@waslaeuftin/validators";

export interface RawProviderMovie {
  cinemaId: number;
  name: string;
  provider?: string;
  providerFilmId?: string;
  evidence?: MovieIdentityEvidence;
  /** Film details could not be loaded, so missing evidence is unknown, not withdrawn. */
  evidenceUnavailable?: boolean;
  sourceMetadata?: Record<string, unknown>;
}
