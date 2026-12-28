"use client";

import { useCallback } from "react";
import { useReportWebVitals } from "next/web-vitals";

import { trackEvent } from "@waslaeuftin/helpers/analytics";

export function WebVitals() {
  useReportWebVitals(
    useCallback((metric: { name: string; value: number; rating: string }) => {
      // Use the existing analytics integration; no new endpoint or identifiers.
      trackEvent("web-vital", {
        metric: metric.name,
        value: Math.round(metric.value * 1000) / 1000,
        rating: metric.rating,
        page: window.location.pathname,
      });
    }, []),
  );
  return null;
}
