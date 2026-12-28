import { headers } from "next/headers";

import { WebVitals } from "@waslaeuftin/components/WebVitals";
import { env } from "@waslaeuftin/env";

export const Analytics = async () => {
  const hostname = (await headers()).get("host");

  if (
    hostname === "waslaeuft.in" &&
    env.NODE_ENV === "production" &&
    env.UMAMI_URL &&
    env.UMAMI_WEBSITE_ID
  ) {
    return (
      <>
        <WebVitals />
        {/* Poll paths grant access. They can also appear in the referrer after navigation. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `window.filterAnalytics = (_, payload) =>
          !JSON.stringify(payload).includes('/kinoabend/') && payload;`,
          }}
        />
        <script
          defer
          data-before-send="filterAnalytics"
          data-exclude-hash="true"
          src={`${env.UMAMI_URL}/script.js`}
          data-website-id={env.UMAMI_WEBSITE_ID}
        ></script>
      </>
    );
  }

  return null;
};
