import { Clock3 } from "lucide-react";

import type { ListingShowing } from "@waslaeuftin/core";
import { TicketLink } from "@waslaeuftin/components/movie-listing/TicketLink";
import { categorizeShowingTags, formatShowingTime } from "@waslaeuftin/core";

type ShowingTimePillProps = {
  showing: ListingShowing;
  movieName: string;
  cinemaName: string;
};

export const ShowingTimePill = ({
  showing,
  movieName,
  cinemaName,
}: ShowingTimePillProps) => {
  const formattedTime = formatShowingTime(showing.dateTime, showing.timeZone);
  const formattedDate = new Intl.DateTimeFormat("de-DE", {
    dateStyle: "full",
    timeZone: showing.timeZone ?? "Europe/Berlin",
  }).format(new Date(showing.dateTime));
  const { prominentTags, infoItems } = categorizeShowingTags(
    showing.tags ?? [],
    showing.showingAdditionalData,
  );
  const context = [
    movieName,
    cinemaName,
    formattedDate,
    `${formattedTime} Uhr`,
    ...prominentTags,
    ...infoItems,
  ].join(", ");
  const bookingUrl = showing.bookingUrl?.trim();
  const ariaLabelText = bookingUrl
    ? `Tickets für ${context} buchen`
    : `${context}. Onlinebuchung nicht verfügbar`;
  const time = (
    <>
      <Clock3 className="h-3 w-3 sm:h-3.5 sm:w-3.5" aria-hidden="true" />
      <span>{formattedTime}</span>
    </>
  );

  return (
    <div className="border-border/80 text-foreground inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold">
      {bookingUrl ? (
        <TicketLink
          placement="showing"
          href={bookingUrl}
          aria-label={ariaLabelText}
          title={ariaLabelText}
          className="hover:text-primary focus-visible:ring-ring inline-flex min-h-7 items-center gap-1.5 rounded-md focus-visible:ring-2 focus-visible:outline-none"
        >
          {time}
        </TicketLink>
      ) : (
        <span
          aria-label={ariaLabelText}
          title={ariaLabelText}
          className="inline-flex flex-wrap items-center gap-1.5"
        >
          {time}
          <span className="text-muted-foreground text-[10px] font-normal">
            Onlinebuchung nicht verfügbar
          </span>
        </span>
      )}
      {prominentTags.map((tag) => (
        <span
          key={tag}
          className="bg-primary/15 text-primary rounded-full px-1.5 py-0.5 text-[10px] leading-none font-semibold whitespace-nowrap uppercase"
        >
          {tag}
        </span>
      ))}
      {infoItems.length > 0 && (
        <details className="max-w-full">
          <summary
            aria-label={`Vorstellungsinformationen: ${context}`}
            className="border-border text-muted-foreground hover:bg-muted focus-visible:ring-ring flex h-7 w-7 cursor-pointer list-none items-center justify-center rounded-full border italic focus-visible:ring-2 [&::-webkit-details-marker]:hidden"
          >
            i
          </summary>
          <div className="max-w-xs py-1 text-xs font-normal wrap-anywhere">
            {infoItems.join(" · ")}
          </div>
        </details>
      )}
    </div>
  );
};
