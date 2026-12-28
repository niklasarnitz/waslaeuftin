"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { LoadingSpinner } from "@waslaeuftin/components/LoadingSpinner";
import { useEnglish } from "@waslaeuftin/lib/language";

export default function DidCreateMovieRequest() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <RequestSuccess />
    </Suspense>
  );
}

const RequestSuccess = () => {
  const searchParams = useSearchParams();
  const english = useEnglish();

  return (
    <div className="p-10">
      <h1 className="text-2xl font-bold">
        {english ? "Cinema request saved" : "Kinowunsch gespeichert"}
      </h1>
      <p className="text-muted-foreground">
        {english
          ? "Thank you for your request."
          : "Vielen Dank für deinen Wunsch."}
        {searchParams.get("issue-number") && (
          <>
            <br />
            {english
              ? "You can check the current status of your request here:"
              : "Den aktuellen Status deines Wunsches kannst du unter folgendem Link einsehen:"}
            <br />
            <Link
              href={`https://github.com/niklasarnitz/waslaeuftin/issues/${searchParams.get("issue-number")}`}
            >{`https://github.com/niklasarnitz/waslaeuftin/issues/${searchParams.get("issue-number")}`}</Link>
          </>
        )}
      </p>
    </div>
  );
};
