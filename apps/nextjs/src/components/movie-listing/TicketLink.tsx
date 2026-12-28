"use client";

import type { ComponentProps } from "react";
import Link from "next/link";

import { trackEvent } from "@waslaeuftin/helpers/analytics";

type TicketLinkProps = Omit<
  ComponentProps<typeof Link>,
  "onClick" | "onAuxClick"
> & {
  /** A specific screening time, or a cinema's general ticket source link. */
  placement: "showing" | "source";
};

export const TicketLink = ({ placement, ...props }: TicketLinkProps) => {
  // Not data-umami-event: Umami cancels same-tab clicks on such links and
  // navigates only once its request settles. Never add the URL or film here.
  const trackClick = () => trackEvent("ticket-click", { placement });

  return (
    <Link
      {...props}
      onClick={trackClick}
      onAuxClick={(event) => {
        // Middle click opens the ticket page in a new tab; right click doesn't.
        if (event.button === 1) trackClick();
      }}
    />
  );
};
