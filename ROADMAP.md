# wasläuft.in product roadmap

wasläuft.in is a free public utility for finding a screening that fits your day, across cinemas and town boundaries. Improve search visibility and programme reliability together, then release the redesigned experience, group planning and personalization in that order.

In Umami’s 28 November–27 December 2026 analysis, 737 of 871 browser visits started on cinema pages. Only three visits carried a Google referrer. That warrants investigation in Search Console. It doesn’t prove an indexing problem, and without ticket-click tracking we can’t tell whether a one-page visit succeeded.

## Cinema fetching stays entirely under our control

Our code runs on our servers. It contacts cinema and ticketing sources directly, schedules refreshes, parses listings, matches films, removes duplicates, stores results and monitors failures. **Never outsource fetching**, including retries, fallback adapters or browser automation. If we can’t fetch a source ourselves, flag the coverage gap and link to the official programme.

Keep the existing shared TypeScript codebase, PostgreSQL and self-hosted Umami. Run search, recommendations, account management, synchronization, notification scheduling and monitoring ourselves. Use an external service only when no self-hosted or on-device option can deliver the capability. Lower cost or easier maintenance alone doesn’t qualify. Review existing dependencies as well as new ones. Document the necessity, data disclosed and behavior during an outage before adopting an exception.

## A + B. Start with search visibility and trustworthy listings

- [ ] Compare Search Console clicks, impressions and index coverage with Umami landing pages. Inspect representative cinema, city and movie URLs, including redirects, canonical links, sitemaps, structured data and internal links. Preserve existing URLs or redirect permanently.
- [ ] Build reusable landing pages but index only useful combinations supported by search demand and sufficient listings. Start with evidence from Search Console, not every possible filter. Keep private searches and polls out of the index.
- [ ] Measure outbound ticket clicks separately from purchases. Establish baselines for performance, coverage, provider failures, stale listings and movie mismatches. Don’t optimize for longer visits.
- [ ] Distinguish a failed refresh from an unpublished programme. Detect anomalies and duplicates, try another in-house adapter, warn while retained listings remain credible, and hide unreliable sessions. Show the last successful refresh and official link. Test outages, recovery and conflicting feeds before expanding coverage.
- [ ] Publish coverage and missing-cinema request status. Accept moderated corrections, then add free verified operator profiles. Preserve source and verification dates. Never sell ranking or visitor data.

## C. Make the programme quick to scan and discovery inviting

Start with Germany, Austria and Switzerland, German and English interfaces, and all cinema events, including festivals, live broadcasts and special screenings. Support cross-border discovery, local times and regional release dates from the start. Expand through Europe before going worldwide.

Web and native share data and rules. Every core task works on the web without installing an app. Native can add widgets, offline programmes and timely reminders. Use five destinations, with compact programme controls and richer imagery on discovery and film pages.

| Destination | Visitor experience                                                                                                                                                                                                                                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Programm    | Search immediately or explicitly request location. Remember the area, radius, pinned and excluded cinemas, sorting and view. Follow location only by request. Reset date and time; use language and format preferences to rank without silently hiding results. Switch between expandable film cards and chronological screenings. |
| Entdecken   | Show curated new releases, local additions and upcoming events. Distinguish a regional release from a film newly playing across the selected cinemas. Don’t claim a final screening from an incomplete schedule. Film pages show seven days as a mobile agenda or desktop cinema matrix.                                           |
| Kinos       | Keep each venue’s programme separate. Offer nearby alternatives per film and expand them when filters yield no matches. Prioritize convenience and estimated finish times, then accessibility and auditorium details, then availability, then price. Label estimates and unknowns.                                                 |
| Merkliste   | Save films locally without registration. Offer optional synchronization and alerts in phase E.                                                                                                                                                                                                                                     |
| Kinoabend   | Collect screenings while browsing. Give shared planning its own destination in phase D.                                                                                                                                                                                                                                            |

Use deterministic search for titles, people, places, dates, times, formats and languages. **No AI for now.** Separate interface, spoken and subtitle languages. Show confirmed matches first and label inferred or unknown details without a strict-mode toggle. Make searches shareable without exposing precise coordinates or private preferences.

Test the core journey with a visitor between Rastatt and Karlsruhe who wants Friday evening screenings across both towns, excludes inconvenient cinemas and changes the time without losing their area.

## D. Let groups decide without accounts

Share one screening or a shortlist through a wasläuft.in link with booking and calendar actions. Let friends vote Ja, Vielleicht or Nein, select “Alle passen,” make exceptions and revise votes. Highlight the best attendance, flag expired or cancelled screenings and let the organizer edit and finalize through a separate private link. Delete polls after the event. Never treat a vote or ticket click as attendance.

## E. Connect watchlists without duplicating Trackerr

Keep accounts optional and passwordless. Merge local saves without losing entries. With consent, synchronize one watchlist both ways using shared TMDB movie IDs. Preserve both copies on disconnect. Trackerr owns the journal and ratings; wasläuft.in owns screening alerts. Ask before logging a cinema visit.

Turn saved searches into Kino-Abos. Offer immediate time-sensitive alerts, daily summaries and weekly programmes, with separate notification preferences. Explain recommendations using metadata and explicit preferences. Use Trackerr history only with consent; group suggestions require every participant’s consent and keep individual histories private.

**First decision after the audit:** choose the first search landing pages and provider fixes from measured gaps. Traffic and reliability targets remain proposals until those baselines exist.
