-- Without expression statistics PostgreSQL estimated one third of the table
-- would match and scanned the entire history even with an empty index.
CREATE STATISTICS "Showing_booking_url_length_stats"
ON (coalesce(length("bookingUrl"), 0)) FROM "Showing";
ANALYZE "Showing";
