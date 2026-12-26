import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  scheduleCalendarDate,
  serializeCalendarDate,
  validDateParam,
} from "@waslaeuftin/helpers/calendarDate";

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/tomorrow") {
    const destination = request.nextUrl.clone();
    destination.pathname = "/";
    destination.searchParams.set(
      "date",
      serializeCalendarDate(scheduleCalendarDate(1)),
    );
    return NextResponse.redirect(destination);
  }

  const { searchParams } = request.nextUrl;
  if (searchParams.has("date") && !validDateParam(searchParams)) {
    const destination = request.nextUrl.clone();
    destination.searchParams.delete("date");
    return NextResponse.redirect(destination);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/tomorrow",
    "/city/:path*",
    "/cinema/:path*",
    "/movie/:path*",
  ],
};
