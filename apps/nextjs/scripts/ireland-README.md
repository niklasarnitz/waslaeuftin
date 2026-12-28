# Republic of Ireland cinema registration

Run from `apps/nextjs`. Only apply needs a migrated disposable local PostgreSQL database.
The directory covers MyVue, Omniplex, IMC, Arc, OdeonIE, MoviesAt and CineworldIE.
It excludes Northern Ireland. The Irish and British Vue cinemas share one refresh
job, with release market and calendar day determined per cinema.

```sh
# Offline directory, no DB or network.
bun scripts/ireland.ts
# Check the live location and programme and save the plan for review.
bun scripts/ireland.ts --provider Omniplex --venue cork --validate-programme > cork.json
# After checking the address, coordinates, city and mapping, register locally.
bun scripts/ireland.ts --provider Omniplex --venue cork --apply --review cork.json --snapshot cork-before.json --confirm-local-db
```

Omit `--venue` on both commands to review and register a whole provider. Apply
requires an unchanged plan, repeats live checks, writes an exclusive snapshot
and refuses conflicts or active refreshes. Use a new snapshot filename on each
run. Never point `DATABASE_URL` at a shared database or tunnel. Registration
does not import screenings. The normal scheduled or manual refresh does that.

Vue uses its guest API. Omniplex and IMC follow advertised dates. Arc uses
the date panels on each venue page. ODEON, Movies@ and Cineworld use public
Entertainment.ie listings. Movies@ links to a session, ODEON and Cineworld to
the operator. HTML listings cannot establish complete coverage: a missing
screening alone does not withdraw it. Cancelled sessions can remain visible.

## Location evidence

`--validate-programme` and `--apply` recheck every selected address and pin
before checking programmes. Omit both selectors during validation to check all
63 locations. An unavailable source, changed location or unrecognized page
stops registration. Review the source manually rather than retrying in a loop.
Use one manual run at a time, not a scheduled job: location requests are serial,
spaced at least 1.1 seconds apart and reused within a run. Nominatim lookups
use only reviewed object IDs in batches of at most 40 (two requests for all 59).

Each plan shows `addressSource` and `coordinateSource`. `ireland-location-evidence.ts`
compares normalized address text from the venue pages, IMC's directory cards,
Arc's cinema information pages and ODEON's public `prod-beta` venue pages.
For Newbridge, ODEON lists Whitewater on Main Street; the reviewed cinema
pin uses Athgarvan Road. Mullingar uses Omniplex's business park description
instead of its conflicting footer. Movies@ uses the street, locality and county
returned for each OSM feature, not an operator-confirmed postal address.

Vue pins come from the operator's embedded maps and Nutgrove from Entertainment.ie
venue 12343. Other pins use [© OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright)
via Nominatim. These are proximity points, not surveyed entrances. Both Drogheda
pins represent the host shopping centre rather than the cinema itself.
