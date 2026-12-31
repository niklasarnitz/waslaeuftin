# waslaeuft.in

Turborepo for the waslaeuft.in web app and future Expo clients.

## Workspaces

- `apps/nextjs`: Next.js web app and HTTP adapters
- `apps/expo`: Expo client scaffold consuming the shared tRPC contract
- `packages/api`: tRPC routers and client-safe router types
- `packages/db`: Prisma client, schema, and migrations
- `packages/validators`: schemas shared by web, API, and mobile clients
- `tooling/*`: shared TypeScript, ESLint, Prettier, and Tailwind config

The `@waslaeuftin/api` root export contains only types and is safe to import from
Expo. Server runtimes use `@waslaeuftin/api/server`. Prisma stays behind
`@waslaeuftin/db` and must not be imported by mobile code.

## Development

Use Node **22.21.0** (`.nvmrc`) and Bun **1.4.4** (`packageManager`), matching
CI and Docker. Point `DATABASE_URL` at a disposable local PostgreSQL database
before applying migrations. Do not copy a production URL into this workflow.

```bash
bun install --frozen-lockfile
cp .env.example .env
# Edit .env with your local PostgreSQL connection and development settings.
bun run db:migrate
bun run dev:web
```

Use migrations for integration databases: `db:push` does not reproduce custom
SQL CHECK constraints and is not a replacement for migration deployment.

Start the Expo client separately:

```bash
bun --filter @waslaeuftin/expo dev
```

## Optional Trackerr watchlist sync

Leave `TRACKERR_ORIGIN` empty for browser-only saves. Deploy Trackerr's
`/connect/waslaeuftin` consent page and `/api/waslaeuftin` routes first.
Set `WASLAEUFTIN_ORIGIN` on Trackerr to the canonical web origin and
`TRACKERR_ORIGIN` here to Trackerr's HTTPS origin, without trailing slashes.
For local testing use separate loopback hosts, for example `http://localhost:3000`
and `http://127.0.0.1:3001`. Cookies are shared across ports on the same host.
Keep callback query strings out of access logs and bypass caches for `/api/trackerr/*`.

Connect from `/merkliste`. The browser merges both lists on first approval,
then sends explicit changes and refreshes while the site is visible. Missing
browser data never requests remote deletions. Only movie TMDB IDs are shared
for edits. Films without IDs stay local. Disconnect revokes this browser's
grant without clearing either list. No shared database or admin login is needed.

## Optional browser push for saved searches

Set `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` (a
`mailto:` address or `https:` URL) to enable it. Generate the key pair once with
`bunx web-push generate-vapid-keys` from `apps/nextjs`. Replacing the keys
invalidates every existing subscription. Without all three, or with
`BACKGROUND_JOBS_ENABLED=false`, `/api/kino-abo` returns no public key and
rejects new subscriptions; browsers can still delete theirs.

Apply `20261228200000_kino_abos` before deploying. A job in the web server checks
every ten minutes from 08:00 to 21:50: instant searches each time, daily searches once from 08:00 and
weekly programmes on Mondays from 08:00 (Europe/Berlin). It needs outbound HTTPS
to `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com`
and `*.notify.windows.com`; other endpoints are refused.

The database keeps the push endpoint, its keys, the filters and the showing IDs
already reported. Rows are deleted when the browser unsubscribes, saves no active
search, the push service reports the endpoint gone, or the browser has not saved
its searches for 180 days. Sends with an unknown outcome are not retried.

## CinemaxX / Vue

CinemaxX uses its direct guest API, including HOLI Hamburg. The `CinemaxxVue`
provider participates in nightly and manual updates. Each successful refresh
replaces that cinema's schedule and updates `lastFetchedAt` in one transaction;
failed or empty feeds retain the previous schedule. Manual Run actions always
refetch all cinemas for the selected providers; scheduled updates retain the
five-hour freshness filter.

To migrate existing Kinoheld cinema records without changing IDs or slugs, run
from the repository root with the database, TMDB, and S3 environment configured:

```bash
bun apps/nextjs/scripts/migrate-cinemaxx-vue-cinemas.ts
bun apps/nextjs/scripts/migrate-cinemaxx-vue-cinemas.ts --apply
```

The first command previews exact venue matches. Applying validates all feeds,
saves a rollback snapshot under `.cache`, and atomically replaces the schedules
and provider mappings. Cinemas absent from the database are reported, not created.
Deploy the provider code along with the migration so subsequent nightly updates
continue using the direct source.

## Italian cinemas

Apply `20261228220030_italy_country` and `20261228220100_italian_cinemas` before deploying.
Use an existing `ITALY` cinema and run `bun apps/nextjs/scripts/configure-native-cinema.ts <provider> <local-id> <mapping>`
from the root. The command previews a live programme. Verify the venue, booking links
and reuse permissions before adding `--apply`. It does not create cinemas.

| Provider   | Mapping                                                             | Examples                                                                                |
| ---------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Webtic     | Numeric LocalId from the Webtic directory                           | Notorious Curno `6122`, Arcadia Melzo `5085`, Cinelandia Como `5343`, Astra Como `5689` |
| 18tickets  | Venue subdomain without `.18tickets.it`, not the group homepage     | Eurcine `eurcine.ccroma`, Lux Aprilia `luxaprilia`                                      |
| 2Tickets   | Numeric venue ID after `/Biglietto/Esercizio/Titoli/`               | Teatro Bismantova `5767`                                                                |
| Cinebot    | Venue slug on `ticket.cinebot.it`                                   | Cinema Teatro Corallo `corallobardolino`                                                |
| LiveTicket | Venue path on `www.liveticket.it` without leading or trailing slash | Cinema Aprica `cinemaaprica`                                                            |
| UciItalia  | Slug after `/cinema/` on ucicinemas.it                              | `uci-cinemas-bicocca-milano`                                                            |
| TheSpace   | Numeric Vue venue ID from the booking link                          | Bologna `1003` (unverified: guest API returned HTTP 403)                                |

Manual and scheduled runs update observed sessions. A missing session alone does
not withdraw a listing because these sources can return partial schedules.
For Webtic and 18tickets, the importer then looks up each missing ticket and
withdraws it only if the ticket system no longer has it at that time. It checks
up to 60 tickets per cinema and run.
Keep TheSpace disabled until a live preview succeeds from the deployment network.

## German cinema feed repairs

Apply `20261229130000_german_cinema_feeds` and `20261229130100_cinema_aliases`
before deploying the updater. With the importer environment loaded, run
`bun apps/nextjs/scripts/activate-german-cinemas.ts` from the root to check the
reviewed mappings against live programmes without writing to the database.
Review the venues and counts before adding `--apply` outside a provider run.
The script saves the prior mappings under `.cache`, resolves films, then
commits the mappings, aliases and listings in one transaction. A source
change with new future listings requires fresh review. Old IDs and favourites
resolve to the retained cinema. Express keeps its own booking slug.

Dolphin reads the public quick selector at Xinedome, Kino-Center Nastätten
and Linden-Theater Geisenheim. The latter two use the compatible Cinster
format. Missing sessions in this partial feed never imply cancellation.

## Cineamo

Cineamo reads the public showings API at `api.cineamo.com` for German cinemas
without a working programme elsewhere. Apply `20261230170000_cineamo` before
deploying. The importer keeps entries with a TMDB film ID and sneak previews.
It skips all others, because concerts, courses and "geschlossen" notes look the
same as films without an ID. A programme that changes between pages fails the
refresh, so a partial list never withdraws screenings.

Activate a reviewed venue with `configure-native-cinema.ts Cineamo <local-id>
<cineamo-cinema-id>`, first without `--apply`.

## Yorck, Cinetixx, Cineprog and UCI

All four sources participate in scheduled and manual provider updates. Configured
cinemas prefer their native programme over Kinoheld. Native film/session IDs,
observed movie evidence, rooms, version labels and raw source metadata are kept
with retrieval timestamps. Yorck's explicit TMDB IDs still pass the normal movie
identity checks; they are not unconditional matches. Unknown language,
availability and cancellation states are not inferred from sales flags.

Yorck uses its public Sessions API and film pages; Cinetixx uses its anonymous
programme JSON. Cineprog reads the embedded programme/detail data used by WOKI
and Park-Kino. UCI uses programme HTML: a Chromium network investigation found
HTML slider snippets, but no usable JSON schedule feed. Other Cineprog website
templates are not assumed compatible.

UCI blocks the production datacenter IP, including browser-like TLS clients.
Set `UCI_PROXY_URL` to the private home-egress HTTP CONNECT proxy managed in
`niklasarnitz/ops` (`stacks/uci-proxy`). It permits only delta → UCI Germany,
UCI Italy and Reel Cinemas (UK), which block the server the same way, on port 443
over Tailscale, without intercepting TLS. Discovery and programme fetches use
this proxy in both Node and Bun; other providers remain direct. Leave it empty
for local direct requests. Proxy failures fail the refresh normally, retaining
previous listings and freshness rather than silently returning an empty feed.

**Apply `20261102220000_add_native_cinema_providers` before deploying this code.**
The Docker entrypoint does not apply migrations. Then deploy the new importer
before activating any native mappings. The migration retains legacy slot keys
and adds native session identity so simultaneous rooms are not collapsed.

Use `apps/nextjs/scripts/configure-native-cinema.ts` with an existing local cinema
ID and a verified native venue mapping. Run from the repository root with the
database environment loaded. These examples are dry runs; replace the local ID
placeholder after checking the physical venue:

```text
bun apps/nextjs/scripts/configure-native-cinema.ts Yorck <local-id> 1001 delphi-lux
bun apps/nextjs/scripts/configure-native-cinema.ts Cinetixx <local-id> 301802645
bun apps/nextjs/scripts/configure-native-cinema.ts Cineprog <local-id> https://www.park-kino.de
bun apps/nextjs/scripts/configure-native-cinema.ts UCI <local-id> 82 berlin-east-side-gallery
```

Only add `--apply` after reviewing the venue and fetched programme. Applying
requires the database, TMDB and S3 environment used by the movie importer. It
saves a rollback snapshot under `.cache` and atomically activates the mapping,
refreshes listings and records freshness. Existing cinema IDs and Kinoheld
metadata remain intact; another direct-provider mapping must be retired
explicitly before switching. No cinema records are created by this script.

Failed, malformed, ambiguous-time or empty feeds leave the previous listings
and freshness intact. Successful refreshes withdraw missing future sessions,
retain historical/withdrawn rows, and update reappearing exact slots in place.
Mapping checks under the cinema lock prevent stale native/Kinoheld refreshes
from writing after a source switch. Native raw evidence remains separate from
canonical movie metadata; a native runtime disagreement does not establish
which source is correct.

## Austrian direct providers

Diesel Kino, Star Movie and Megaplex/Metropol use the native-provider updater.

Apply `20261106120000_add_austrian_cinema_providers` and
`20261106130000_add_missing_tmdb_metadata_fields` before deployment, then run
`bun run db:generate` locally. The Docker entrypoint does not run migrations.

Preview the programmes from the repository root:

```sh
bun apps/nextjs/scripts/create-austrian-cinemas.ts
bun apps/nextjs/scripts/create-austrian-cinemas.ts StarMovie
```

Add `--apply` to register missing cities and cinemas after checking venues and
source permissions. This does not import showings or change existing provider
mappings. Coordinates come from Star Movie contact pages and OpenStreetMap
cinema objects (© OpenStreetMap contributors, ODbL); existing coordinates stay
unchanged. Use `configure-native-cinema.ts` for an existing cinema.

## Movie matching

Matching uses the raw listing title plus observed provider evidence, not just a
cleaned title. Available film IDs, original titles, years, directors and runtimes
are retained on showings. Unconfirmed identities stay scoped to their cinema and
provider; confirmed identities merge by TMDB ID. Remakes without enough evidence,
unnamed Sneaks and multi-film programmes do not receive a guessed film identity.
Sneak and language tags remain separate from the raw display title.

Within a Cinfinity batch, a cinema with no prior decision can reuse another
cinema's fresh match for the same GraphQL movie ID, raw title and evidence.
Disagreement blocks reuse. The original expiry stays in effect, and approval
to change an existing showing never transfers. Artwork is optional: the matcher
scores and accepts films independently of posters. Cover sync can fill gaps later.

Source decisions retain their matcher version, candidates, rejection evidence and
evaluation time. Positive decisions expire after seven days, abstentions after
one day; cache reuse does not renew either deadline. Version, confidence threshold
or source-evidence changes trigger reevaluation. API failures remain retryable.
Runtime evidence allows a five-minute difference; different cuts can therefore
abstain rather than receive an unsafe identity.

Explicit installments and named subtitles constrain every scoring path,
including structured original-title evidence. The matcher accepts a trailing
`- Der Film` as marketing only if the full base title, director and runtime
agree. Screening labels and named accompanying shorts stay in the showing tags.
Keep words such as `English` in titles unless marked as language metadata.
Known concert and retrospective labels require a full title match after
cleanup. The matcher checks director credits for possessive live-orchestra
titles and verifies the two reviewed Cinema! Italia! translations against
the original title, release year, director and runtime. An English lookup for
unresolved retrospectives can only add a title for the same TMDB ID.

Default imports check source slots under a cinema-row transaction lock. An
unchanged session, provider film ID and title can keep its confirmed TMDB movie
when a new evaluation lacks evidence or rejects that movie on runtime alone.
An ambiguous screening stays listed and the cinema remains due for refresh.
Independent sessions at the same time can still update. Completed imports with
holds or some failed cinemas report `PARTIAL`. `ProviderUpdateRun.identityHolds`
stores the conflicts and `/admin` previews the first 20 for each run.

Regular imports can promote a verified source-local fallback in a complete
future window when the current matcher accepts a stored TMDB movie with at
least 0.90 confidence. A corrected runtime can bridge a previous runtime
rejection only for the same candidate and directing team. `--retry-unmatched`
also retries negative decisions and can approve matches at the normal threshold.
For legacy Cinfinity and
KinoTicketsExpress screenings without session IDs, the same ticket identifier
must be present in an unchanged booking URL unique within that slot, with the
same provider, film ID and raw title. It cannot replace a confirmed film.
Elapsed conflicts stay untouched and do not block freshness when the provider
certifies complete coverage starting now.

**Apply the showing-provenance and provider partial results migrations before deployment.**
The Docker entrypoint does not run migrations. Existing ambiguous rows require
separate review; importing a new decision is not a blanket historical repair.

Run these read-only diagnostics from `apps/nextjs` with the root `.env` configured:

```bash
bun run with-env -- bun scripts/diagnose-recurring-unmatched-movies.ts --limit 50
bun run with-env -- bun scripts/update-movies/evaluate-labelled-titles.ts tests/fixtures/heldOutMovieLabels.json ../../.amp/in/artifacts/held-out-matcher-results.json
bun run with-env -- bun scripts/update-movies/plan-showing-repairs.ts ../../.amp/in/artifacts/catalog-review-queue.json ../../.amp/in/artifacts/showing-repair-dry-run.json 400
bun run with-env -- bun scripts/update-movies/report-screening-conflicts.ts ../../.amp/in/artifacts/screening-conflicts.json 60 200
```

The recurring-title report ranks unmatched titles with at least two listed
future showings. It groups trimmed names case-insensitively across movie IDs
for investigation only. It includes the IDs, cinema counts and stored reasons.

The screening conflict report scans upcoming listings by cinema for 60 days
and includes up to 200 examples per category. Check `truncatedCinemaIds` for
venues exceeding 5,000 rows. Categories overlap; parallel sessions are not
necessarily duplicates. The report never applies repairs.

The repair planner accepts an audit queue shaped as
`{ "reviews": [{ "movieId": 123, "flags": ["ambiguous-stored-title"] }] }`.
It includes future showings of flagged movies and all currently unmatched movies,
prioritizes suspicious stored matches, and marks inputs beyond its evaluation
limit as unevaluated. It detects existing and competing proposed target slots.
There is no apply mode. Do not substitute the older title-only bulk cover/remap
scripts for these showing-level proposals.

The frozen 20-case held-out corpus was independently labelled before matcher
evaluation. Only raw titles are evaluated; its target metadata is not treated as
provider evidence. The initial live result was 12 correct accepts, zero wrong
accepts and eight abstentions (three intentional, five unresolved presentation
labels). This small, selected sample is not a whole-catalog accuracy estimate.

Run `bun test --isolate tests/helpers/tmdb/movieMatchingBenchmark.test.ts`
from `apps/nextjs` to compare matcher changes offline. Alongside the original
20 cases, a separate 20-case sample uses raw Berlin and Munich listings for
December 28, 2026, labelled against TMDB before evaluation.

`winterMovieLabels.json` adds 100 distinct raw listings from nine German regions
on December 28 and 31, 2026 and January 3, 2027. Each case records its schedule
URL key and showing ID. Labels were assigned before scoring from German TMDB
search results, including searches for the film without event text. Candidate
dates contain only the displayed year. A null label means multiple films fit
the listing, even after considering any explicit year. None of the 130 candidate
IDs appear in the first two sets.

All three sets now inform matcher rules. `blindMovieLabels.json` adds 20
independently labelled cases with no shared candidate IDs. Keep this fourth set
out of rule development. The first run used the frozen version 17 matcher.
Each set uses a fixed candidate pool and
uniform popularity. The mock TMDB endpoints supply selected credits, runtimes,
localized titles and aliases only when requested. The benchmark also removes
each identifiable film in turn and requires abstention instead of a substitute.
Any miss, wrong match or substitution fails the test. This measures offline
scoring and abstention, not live search coverage or production accuracy.

Run all 500 live cases from `apps/nextjs` with a valid `TMDB_API_KEY`:

```bash
bun run with-env -- bun scripts/update-movies/evaluate-labelled-titles.ts --all ../../.amp/in/artifacts/tmdb-live-500.json
```

This adds 340 distinct titles from Yorck's film pages to the four sets above.
Yorck's native TMDB IDs serve as labels only. The matcher gets no IDs, years
or credits from the provider. A provider can identify a specific screening
even when the title alone is ambiguous. Such abstentions count as misses.
Pass a single JSON fixture in place of `--all` to run that set alone.
`retrievalRecall` counts searched positive cases where any search returned
the target ID before filtering. `retrievedButNotMatched` counts targets found
but not selected. Skipped searches and request errors are reported separately.

The authenticated `/admin` page shows unmatched records and stored reasons by
provider for the next 28 days. It compares the latest decision per showing by
evaluation week. Re-evaluation overwrites earlier decisions, so a change in
rejection rate warrants investigation rather than proving a regression.

## Verification

```bash
bun run typecheck
bun run lint && bun run lint:ws
bun run format
bun run test:api
bun run test:web
bun --filter @waslaeuftin/expo test
bun run test:providers
# Supported web build: Turbo builds workspace declarations before Next.js.
bun run build --filter=@waslaeuftin/web...
```

Do not invoke `next build` directly after a clean install: shared packages expose
generated `dist` types. CI checks the supported root build on a clean checkout,
runs all four deterministic test suites, and applies migrations to an empty
PostgreSQL service before checking migration status and schema drift. Image
publication depends on these checks. Live provider calls are excluded from the
default suite; explicitly opt in with `bun run test:providers:live`. Live failures
may reflect third-party availability or anti-bot restrictions, not regressions.

### Deployment and database changes

Container startup intentionally does **not** migrate the database. Before rollout,
review pending migration SQL, confirm backups and restore procedures, and approve
the migration separately. Apply it once with `bun run db:migrate`, then run
`bun --filter @waslaeuftin/db with-env -- prisma migrate status` against the
approved target before releasing code that requires the schema. Do not use
`db:push` in production. Prefer backward-compatible expand/contract migrations;
rolling back an image does not undo database changes. For an incompatible
migration, stop the rollout and use the reviewed restore/forward-fix plan rather
than automatically dropping columns or resetting the database.

#### Production schema release gate

Image publishes tags independently of deployment. Production must use the
immutable `sha-<commit>` pin in Ops, never the mutable `main` tag. Only `main`
can update that pin. The workflow checks a release operator's approval, without
access to the production database. A missing or mismatched approval blocks the
pin even on later code-only pushes.

For first activation and every change under `packages/db/prisma`:

1. Record the current image and backup. Pause Image, drain or cancel running and
   queued jobs, and remove the repository Actions variable `PRODUCTION_SCHEMA_TREE`.
   Existing runs may retain the old value.
2. Test the upgrade on a restored copy and check compatibility with the running
   and rollback images. Stop incompatible writers. Follow the migration steps
   above, then verify schema drift, migrated data and application behavior.
3. Only after verification, a trusted release operator sets `PRODUCTION_SCHEMA_TREE`
   to the full output of `git rev-parse HEAD:packages/db/prisma` from the verified
   release checkout. Record the commit, tree, checks and approver.
4. Re-enable Image and start a **new** run on `main`. Check the Ops pin, app and
   jobs. To roll back, pause and drain again before pinning a verified compatible
   image. Never restore an old approval without checking the actual database.

The image build requires real Git LFS objects at both download paths:
`apps/nextjs/public/waslaeuftin.apk` and
`apps/nextjs/public/altstore/waslaeuftin.ipa`. Fetch them with
`git lfs pull --include='apps/nextjs/public/**'` before building. Native Expo build
scripts and project sources remain independent of the web image.

The release workflow installs only the web production dependency graph, preserves
generated Prisma/native runtime files, and smoke-tests the finished arm64 image
before publishing it. The smoke container has no outbound network: it checks
startup, cron registration (not execution), and both download sizes. It prints
the image size for release comparisons. Migration approval is still separate.
