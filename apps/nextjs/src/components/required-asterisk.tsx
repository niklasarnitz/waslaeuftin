"use client";

import React from "react";

import { useEnglish } from "@waslaeuftin/lib/language";

export type RequiredAsteriskProps = {
  required?: boolean;
};

export const RequiredAsterisk = ({ required }: RequiredAsteriskProps) => {
  const english = useEnglish();
  if (required)
    return (
      <span className="text-red-600">
        <span aria-hidden="true">*</span>
        <span className="sr-only">
          {english ? " (required)" : " (Pflichtfeld)"}
        </span>
      </span>
    );
};
