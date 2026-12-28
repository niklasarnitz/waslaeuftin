# England venue discovery and registration

Run from `apps/nextjs` using Bun. Full live discovery is separate from the
six reviewed pilots: Vue Accrington (`10051`), Vue Leicester Square (`10030`), Everyman Cambridge
(`G02AM`), Showcase Peterborough (`X06JO`), Arts Picturehouse Cambridge (`002`)
and The Light Cambridge (`cambridge`). The offline pilots are **not** a complete chain estate.
Full discovery returns operator IDs/slugs, venue/source URLs, physical addresses,
published venue geotags, and separate reviewed/candidate/location-verification counts.
Scotland, Wales and Ireland are excluded using postcode-country data or published
Irish Eircodes, never currency. Unknown locations remain visibly unverified and
cannot be registered. No UK directory is silently treated as England-only.
GBP or a UK-wide directory entry never qualifies a venue as English.

Use `--wales` to select the separate Welsh allowlist. For example, run
`bun scripts/england.ts --wales --provider Merlin --venue rhyl --live --validate-programme > reviewed.json`
and repeat `--wales` with the same provider and venue on local apply. Discovery
and candidate mode remain England-only. ODEON and Cineworld schedules come from
public CinemaTimes listings with site-specific official booking links. They do
not authorize withdrawals. Run one probe at a time to respect the crawl delay.

```sh
# Full live directories for all five chains (no DB); optionally filter provider.
bun scripts/england.ts --discover > candidates.json
# Offline discovery; JSON on stdout, diagnostics on stderr. No DB imports.
bun scripts/england.ts
# Recheck official public directory/venue data and geotags, without a DB.
bun scripts/england.ts --live
# Optional real native programme probe (also no DB).
bun scripts/england.ts --provider MyVue --venue 10030 --live --validate-programme

# Save the exact selected plan, then inspect the JSON and its source URLs.
bun scripts/england.ts --provider Picturehouse --venue 002 --live > reviewed.json

# Non-pilots: obtain a new review plan from the actual live directory.
bun scripts/england.ts --candidate --provider Everyman --venue G01VT > reviewed-bath.json
# Where a directory omits a cinema pin, explicitly select a matching OSM cinema
# node using --osm-node ID. Its postcode/operator must match, and its postcode
# country must independently resolve to England. No arbitrary coordinates.
# The fifteen researched exceptions below are supplemented automatically, but
# remain unreviewed. This also repeats their live address/independent checks.
bun scripts/england.ts --candidate --provider Picturehouse --venue 032
```

Review the new city **name, slug and country**, venue name/slug, full English
address/postcode, native ID (including leading zeros), and latitude/longitude.
City centroids are deliberately null, not copied from an arbitrarily selected
cinema. Existing city coordinates are preserved. Correct proposals in
`england-directory.ts` for pilots and regenerate the review; the apply path rejects edited,
stale or broader review manifests. Non-pilot candidates are fetched again on apply
with `--candidate`; retain `--osm-node ID` too if used for review. This supports
individual reviewed registration beyond the pilots without enabling an entire
chain. Extending the allowlist requires checking an
actual English address and a venue-specific coordinate source, not inferring
England from a chain name, currency, bounding box or city-name substring.

Vue IDs/URLs are checked against `/api/microservice/showings/cinemas`.
Everyman and Showcase use their official `/venues-list/` and `/cinemas/`
Gatsby page-data directories and first-party venue map pins. Picturehouse IDs
come from `CINEMA_ID` on each venue page. The Light uses its explicit venue
hostname/guide and address. Picturehouse and The Light Cambridge geotags and
postcodes were checked against the linked OSM cinema objects, not parking or
map viewport centres. OSM data: © OpenStreetMap contributors, ODbL,
<https://www.openstreetmap.org/copyright>. Live validation fails closed if IDs,
address evidence or coordinate evidence change. It does not enter booking flows.

## Explicit, local-only opt-in

This CLI deliberately **refuses shared/remote DB URLs and production mode**.
Use only a disposable local PostgreSQL clone with the UK schema migration and
generated Prisma client installed. Never use a local tunnel to a shared DB.
There is no production override. Bun may load local environment files; explicitly
set `DATABASE_URL` on the command line and never rely on an ambient shared URL.

Use `--preview-local` with the same disposable database before applying. It
reports `create`, `unchanged` or `review` for each proposal, without writes.
Keep the original review manifest for apply, not the database preview.
Before migrating any existing database, audit non-null `Cinema.myVueCinemaId`
values. The migration rejects duplicate or non-UK mappings; resolve those
explicitly before running it. No existing mapping is automatically converted.

```sh
DATABASE_URL='postgresql://USER:PASS@127.0.0.1:5432/DISPOSABLE_LOCAL_DB' \
  bun scripts/england.ts --provider Picturehouse --venue 002 \
  --apply --confirm-local-db --review reviewed.json --snapshot before-002.json

# Same reviewed workflow for a non-pilot. Live directory, country and programme
# checks repeat before any connection to the explicitly selected local DB.
DATABASE_URL='postgresql://USER:PASS@127.0.0.1:5432/DISPOSABLE_LOCAL_DB' \
  bun scripts/england.ts --candidate --provider Everyman --venue G01VT \
  --apply --confirm-local-db --review reviewed-bath.json --snapshot before-bath.json
```

Apply requires one explicit provider and venue, exact prior review, live source
and nonempty native programme validation, no queued/running provider update,
and an exclusive `0600`, fsynced rollback snapshot **before any DB write**.
The snapshot contains the reviewed proposal, existing city/cinema records,
matched venue showings and decision. Keep it private. Its parent directory must
exist. The operation uses one serializable transaction; failures roll back city
and cinema creation. A snapshot left after a rollback is still a valid before
image, not evidence that the operation committed. Use a fresh snapshot path for
every invocation, including an idempotent rerun.

An exact existing mapping/location is unchanged. Conflicting country/city,
name/slug, duplicate native IDs, geotag collisions, other direct/native sources,
or an existing unmapped cinema all stop for manual review. The CLI never guesses
which existing cinema to attach, changes an existing source or geotag, deletes
showings, persists synthetic probe IDs, or triggers an importer/deployment.
Registration itself is explicit opt-in to the normal updater via the selected
native mapping; there is no schema-level disabled-venue field. Initial movie and
showing ingestion is intentionally left to the normal updater, not duplicated
here. Do not run it until source permissions and the registered venue have been
reviewed. No registration is performed by discovery, `--live`, or programme probes.

## Public-directory recheck on 2026-12-28

Full live discovery still returns **173 candidates**: Vue 76 (2 reviewed),
Everyman 46 (1 reviewed), Showcase 13 (1 reviewed), Picturehouse 24 (1 reviewed),
The Light 14 (1 reviewed). The **15 previously unverified locations** now have
English postcode-country evidence and cinema-specific pins. All 15 also passed
`candidateVenue` and individual live `--candidate` dry runs, with an unusable
`DATABASE_URL`. **None became reviewed or active**: the six-pilot allowlist,
exact-manifest review gate, programme checks and local-only DB gate are unchanged.
All **22 foreign exclusions** are unchanged, including three Irish Vue addresses.

Of the 173 English locations, **168 use current postcode-country data and five
retain operator-published terminated postcodes** as explicitly noted below.
English location verification is not a claim of postal deliverability, programme
availability, permission to ingest, or readiness to register the whole estate.
In particular, non-pilot Light venues other than Redhill still lack verified
cinema coordinates and cannot pass `candidateVenue` without further evidence.

### Guarded evidence, not a second activation allowlist

`england-location-evidence.ts` records the 15 exact provider/native-ID/venue-path
identities, original directory addresses, address-source URLs, required source
text and independent OSM cinema-object tags. Discovery re-fetches each selected
address source and OSM object. Changed identities/addresses, mismatching cinema
tags, missing sources or country failures leave the entry unverified with an
error and no usable pin. Picturehouse address checks use only the venue's
`cinemaAdrass` block, not another cinema's address or a travel/parking postcode.
An already established foreign-country exclusion is never overridden.

The following are observations from the live recheck, not inferred coordinates.
Every OSM pin below is an explicit `amenity=cinema` **node**, not a postcode,
town, shopping-centre or building centroid. Full machine-readable source URLs
are also emitted as `addressSource`, `coordinateSource`, `locationSource` and
`evidenceSources` on discovery candidates.

| Provider / native ID                    | First-party address evidence                                                                                                              | Postcode used | Cinema pin (latitude, longitude) / independent record                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vue `10073`, Bury The Rock              | [Landlord's Vue tenant page](https://therockbury.com/vue-cinema), 9 Rock Place                                                            | BL9 0JX       | 53.594238, -2.2916168 — [OSM 4316790314](https://www.openstreetmap.org/node/4316790314), Vue, same venue website and address                                                                                                             |
| Vue `10031`, Finchley Road              | [O2 Centre's Vue page](https://www.o2centre.co.uk/en/play-listing/vue), 255 Finchley Road                                                 | NW3 6LU       | 51.5481248, -0.1815748 — [OSM 1692039757](https://www.openstreetmap.org/node/1692039757), Vue Finchley Road, exact venue website                                                                                                         |
| Everyman `G01OJ`, Northallerton         | [Operator](https://www.everymancinema.com/venues-list/g01oj-everyman-northallerton/), Treadmills, East Rd                                 | DL6 1NW †     | 54.339154, -1.4315132 — [Google cinema place pin](https://www.google.com/maps/place?q=place_id:ChIJA1hwdoK8fkgRcEWZ5juV-so), inside [OSM cinema footprint 1203035736](https://www.openstreetmap.org/way/1203035736); see exception below |
| Everyman `G01VU`, Cheltenham            | [Operator](https://www.everymancinema.com/venues-list/cheltenham/), Regent Arcade, Regent Street                                          | GL50 1EU †    | 51.8986115, -2.0762551 — [OSM 9421181201](https://www.openstreetmap.org/node/9421181201), Tivoli / Everyman Cinemas, Regent Street                                                                                                       |
| Everyman `X11NP`, Manchester St. John's | [Operator](https://www.everymancinema.com/venues-list/x11np-everyman-manchester-st-johns/), ABC Building                                  | M3 4AS †      | 53.4783719, -2.2529037 — [OSM 6945355394](https://www.openstreetmap.org/node/6945355394), named Everyman cinema at 23 Quay Street                                                                                                        |
| Picturehouse `032`, Chester             | [Operator information](https://www.picturehouses.com/cinema/chester-picturehouse/information), Unit 10, Hunter Street                     | CH1 2AR       | 53.1921949, -2.8934310 — [OSM 12310440544](https://www.openstreetmap.org/node/12310440544), Chester Picturehouse                                                                                                                         |
| Picturehouse `030`, Epsom               | [Operator information](https://www.picturehouses.com/cinema/epsom-picturehouse/information), Derby Square                                 | KT19 8AG      | 51.3342725, -0.2658198 — [OSM 12916954544](https://www.openstreetmap.org/node/12916954544), Epsom Picturehouse, same postcode                                                                                                            |
| Picturehouse `011`, Regal               | [Operator information](https://www.picturehouses.com/cinema/regal-picturehouse/information), 2 Boroma Way, Henley-on-Thames               | RG9 2BZ †     | 51.5391685, -0.9050418 — [OSM 283976097](https://www.openstreetmap.org/node/283976097), Regal Cinema / Picturehouse, same postcode                                                                                                       |
| Picturehouse `024`, Crouch End          | [Operator information](https://www.picturehouses.com/cinema/crouch-end-picturehouse/information), 165 Tottenham Lane                      | N8 9BY †      | 51.5816373, -0.1208243 — [OSM 12633147075](https://www.openstreetmap.org/node/12633147075), Crouch End Picturehouse (not nearby ArtHouse)                                                                                                |
| Picturehouse `031`, Ealing              | [Operator information](https://www.picturehouses.com/cinema/ealing-picturehouse/information), Unit 8, Filmworks Walk                      | W5 5FA        | 51.5119899, -0.3068819 — [OSM 11287168754](https://www.openstreetmap.org/node/11287168754), Ealing Picturehouse, same postcode                                                                                                           |
| Picturehouse `029`, Finsbury Park       | [Operator information](https://www.picturehouses.com/cinema/finsbury-park/information), Unit 1 Cinema LS, 17 City North Place             | N4 3FU        | 51.565068, -0.1074654 — [OSM 9519228592](https://www.openstreetmap.org/node/9519228592), Finsbury Park Picturehouse, same postcode                                                                                                       |
| Picturehouse `022`, Central             | [Operator information](https://www.picturehouses.com/cinema/picturehouse-central/information), Great Windmill Street / Shaftesbury Avenue | W1D 7DH       | 51.5107107, -0.1337164 — [OSM 3921178316](https://www.openstreetmap.org/node/3921178316), Picturehouse Central, same postcode                                                                                                            |
| Picturehouse `004`, Ritzy               | [Operator information](https://www.picturehouses.com/cinema/the-ritzy/information), Brixton Oval / Coldharbour Lane                       | SW2 1JG       | 51.4611500, -0.1149611 — [OSM 245955704](https://www.openstreetmap.org/node/245955704), The Ritzy / Picturehouse, same postcode                                                                                                          |
| Picturehouse `023`, West Norwood        | [Operator information](https://www.picturehouses.com/cinema/west-norwood-picturehouse/information), 1–7 Norwood High Street               | SE27 9JU      | 51.4330712, -0.1029573 — [OSM 6589760000](https://www.openstreetmap.org/node/6589760000), West Norwood Picturehouse, exact venue website                                                                                                 |
| The Light `redhill`                     | [Operator](https://redhill.thelight.co.uk/our-venue), 3–11 Gallery Walk, High Street                                                      | RH1 1RU       | 51.2394619, -0.1679671 — [OSM 10988985214](https://www.openstreetmap.org/node/10988985214), The Light, same street/number and exact venue hostname                                                                                       |

### Exceptions and conflicting published data

- **Current country data:** corrected/missing current postcodes are verified
  against `https://api.postcodes.io/postcodes/POSTCODE`, requiring the exact
  postcode and `country: England`. Its latitude/longitude are **never** used.
- **† Terminated postcode country:** the operator still explicitly publishes
  these codes: DL6 1NW (terminated January 2014), GL50 1EU (July 2017), M3 4AS
  (April 2015), RG9 2BZ (April 2024), N8 9BY (November 2022). Current
  postcodes.io lookup returns 404. Only these five exact identity/source-address
  exceptions consult [Find That Postcode's ONS-derived records](https://findthatpostcode.uk/),
  at `/postcodes/POSTCODE.json`. The live result must match the exact postcode,
  recorded termination date, `ctry: E92000001` and `ctry_name: England`.
  Discovery explicitly labels the historical status in `locationNotes`.
  No coordinates are taken from historical postcode records, and no generic
  “404 means England” or nearest-postcode fallback exists.
- **Bury:** Vue still publishes terminated BL9 0YB. The landlord's cinema-specific
  tenant page and OSM/FHRS-derived cinema address agree on BL9 0JX. The landlord's
  separate management-office postcode BL9 0JY is **not** used.
- **Finchley Road:** Vue's address incorrectly ends with coordinates instead of
  a postcode. O2's own tenant/address page supplies NW3 6LU; the independent
  [FSA cinema record 425324](https://ratings.food.gov.uk/business/425324) also
  specifies Unit 1a, O2 Centre, 255 Finchley Road, NW3 6LU.
- **Northallerton:** the directory pin (54.3383702, -1.4310334) is south of the
  actual cinema footprint. The recorded Google cinema-place pin above is used
  instead; it is **not** an OSM-way centre. Each discovery re-fetches the full
  OSM way and verifies the cinema name, exact operator website and DL6 1AU
  address, then checks that the observed place pin is inside its polygon.
  The Google place record was observed on the recheck (record dated 2026-11-04);
  Google is not scraped on every discovery. [FSA 1852324](https://ratings.food.gov.uk/business/1852324)
  independently lists Everyman Cinema, 5 Treadmills, Crosby Road, DL6 1AU.
  The output retains the operator's DL6 1NW, marked historical, rather than
  silently claiming the operator publishes the FSA delivery address.
- **Cheltenham:** OSM retains the former Tivoli name; its `addr:housename` is
  Everyman Cinemas. The operator explicitly says Tivoli joined Everyman.
  [FSA 1735677](https://ratings.food.gov.uk/business/1735677) and the
  [Regent Arcade landlord](https://www.regentarcade.co.uk/) use GL50 1JZ.
  The output retains the operator's historical GL50 1EU and documents the
  difference; the old directory pin is replaced by the actual cinema node.
- **Redhill:** the operator guide and venue page publish RH1 1RA, which has no
  current postcode record. The exact-host OSM cinema node uses RH1 1RU,
  independently corroborated by [Flicks' cinema record](https://www.flicks.co.uk/cinema/the-light-redhill/).
  The street/number and operator identity agree; RH1 1RU resolves to England.
- **Picturehouse pins:** the selector is not treated as geospatial truth:
  Chester has no selector pin, and Ealing/Finsbury Park/West Norwood in
  particular have offset selector points. The linked named cinema nodes replace
  them. No nearby car park, travel-map viewport or ArtHouse Crouch End pin is used.
