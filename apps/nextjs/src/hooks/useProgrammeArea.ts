"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  clampRadius,
  DEFAULT_RADIUS_KM,
  readSavedAreas,
  selectArea,
  useSavedAreas,
} from "@waslaeuftin/hooks/useSavedAreas";
import { useEnglish } from "@waslaeuftin/lib/language";

type Coordinates = {
  latitude: number;
  longitude: number;
};

const RADIUS_COOKIE_NAME = "nearby-radius";
const RADIUS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year
// Firefox never calls either callback when the permission prompt is dismissed
// or the OS denies location access, and the API timeout only starts after
// permission is granted, so we need our own watchdog.
const LOCATION_WATCHDOG_MS = 15000;

const getInitialRadius = () => {
  if (typeof document === "undefined") return DEFAULT_RADIUS_KM;
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${RADIUS_COOKIE_NAME}=([^;]*)`),
  );
  const stored = Number(match?.[1]);
  return match && Number.isFinite(stored)
    ? clampRadius(stored)
    : DEFAULT_RADIUS_KM;
};

export function useProgrammeArea(enabled = true) {
  const english = useEnglish();
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null);
  const [errorCode, setLocationError] = useState<
    "unsupported" | "timeout" | "blocked" | "failed" | null
  >(null);
  const locationError =
    errorCode &&
    {
      unsupported: english
        ? "Your browser does not support location sharing."
        : "Dein Browser unterstützt keine Standortfreigabe.",
      timeout: english
        ? "Your location could not be determined. Please allow access in your browser and try again."
        : "Standort konnte nicht ermittelt werden. Bitte erlaube den Zugriff im Browser und versuche es erneut.",
      blocked: english
        ? "Location access was blocked. Please allow access in your browser."
        : "Standortzugriff wurde blockiert. Bitte erlaube den Zugriff im Browser.",
      failed: english
        ? "Your location could not be read. Please try again."
        : "Standort konnte nicht gelesen werden. Bitte versuche es erneut.",
    }[errorCode];
  const [isLocating, setIsLocating] = useState(false);
  const { areas, activeArea } = useSavedAreas();
  const activeId = activeArea?.id ?? null;
  // A saved area has its own radius; this one belongs to the live location.
  const [liveRadiusKm, setLiveRadiusKm] = useState(getInitialRadius);
  const setLiveRadius = useCallback((radius: number) => {
    setLiveRadiusKm(radius);
    document.cookie = `${RADIUS_COOKIE_NAME}=${radius}; path=/; max-age=${RADIUS_COOKIE_MAX_AGE}; SameSite=Lax`;
  }, []);
  const center = activeArea ?? coordinates;
  const appliedRadiusKm = activeArea?.radiusKm ?? liveRadiusKm;
  const locationRequestId = useRef(0);
  const locationWatchdog = useRef<number | undefined>(undefined);

  // A location that arrives later must not replace an area chosen meanwhile.
  const cancelLocationRequest = () => {
    locationRequestId.current++;
    window.clearTimeout(locationWatchdog.current);
    setIsLocating(false);
    setLocationError(null);
  };

  const requestLocation = () => {
    const previousArea = readSavedAreas().activeId;
    if (!("geolocation" in navigator)) {
      setLocationError("unsupported");
      return;
    }

    const requestId = ++locationRequestId.current;
    setLocationError(null);
    setIsLocating(true);

    window.clearTimeout(locationWatchdog.current);
    locationWatchdog.current = window.setTimeout(() => {
      if (requestId !== locationRequestId.current) return;
      setLocationError("timeout");
      setIsLocating(false);
    }, LOCATION_WATCHDOG_MS);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        // A late success (e.g. permission granted after the watchdog fired)
        // is still useful, so accept it as long as no newer request started.
        if (requestId !== locationRequestId.current) return;
        window.clearTimeout(locationWatchdog.current);
        setCoordinates({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        if (previousArea !== null && readSavedAreas().activeId === previousArea)
          selectArea(null);
        setLocationError(null);
        setIsLocating(false);
      },
      (error) => {
        if (requestId !== locationRequestId.current) return;
        window.clearTimeout(locationWatchdog.current);
        setLocationError(error.code === 1 ? "blocked" : "failed");
        setIsLocating(false);
      },
      {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 5 * 60 * 1000,
      },
    );
  };

  // Never trigger a permission prompt on page load.
  useEffect(() => {
    if (!enabled) return;
    const initialRequest = locationRequestId.current;
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then(({ state }) => {
        if (
          state === "granted" &&
          locationRequestId.current === initialRequest &&
          readSavedAreas().activeId === null
        )
          requestLocation();
      })
      .catch(() => undefined);

    return cancelLocationRequest;
  }, [enabled]);

  return {
    activeArea,
    center,
    appliedRadiusKm,
    locationError,
    setLiveRadius,
    picker: {
      areas,
      activeId,
      live: !activeArea && Boolean(coordinates),
      isLocating,
      onSelect(id: number) {
        cancelLocationRequest();
        selectArea(id);
      },
      onUseLocation: requestLocation,
      onSaved: cancelLocationRequest,
    },
  };
}
