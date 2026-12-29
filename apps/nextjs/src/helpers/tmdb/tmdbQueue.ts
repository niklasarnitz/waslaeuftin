import { RateLimitedQueue } from "@waslaeuftin/helpers/RateLimitedQueue";

// Shared by all providers, which import in parallel. TMDB allows about 40
// requests per second; stay at half of that.
export const tmdbQueue = new RateLimitedQueue(10, 50);
