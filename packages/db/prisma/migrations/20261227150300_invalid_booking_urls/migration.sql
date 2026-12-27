CREATE INDEX CONCURRENTLY "Showing_invalid_url_idx"
ON "Showing" ((coalesce(length("bookingUrl"), 0)))
WHERE coalesce(length("bookingUrl"), 0) < 15;
