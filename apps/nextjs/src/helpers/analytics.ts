type UmamiWindow = Window & {
  umami?: {
    track: (event: string, data: Record<string, string | number>) => void;
  };
};

/** Does nothing where the self-hosted Umami script is absent or blocked. */
export const trackEvent = (
  event: string,
  data: Record<string, string | number>,
) => {
  (window as UmamiWindow).umami?.track(event, data);
};
