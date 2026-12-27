CREATE INDEX CONCURRENTLY "Movie_name_trgm_idx" ON "Movie" USING gin (name gin_trgm_ops);
