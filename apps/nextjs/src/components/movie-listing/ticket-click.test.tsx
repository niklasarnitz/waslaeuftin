import type { ComponentProps, MouseEvent } from "react";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

type LinkProps = ComponentProps<"a">;

// Records the handlers of every link the listing renders.
let links: LinkProps[] = [];
await mock.module("next/link", () => ({
  default: (props: LinkProps) => {
    links.push(props);
    return <a {...props} />;
  },
}));
const { MovieCard } =
  await import("@waslaeuftin/components/movie-listing/MovieCard");

const bookingUrl = "https://tickets.example/checkout?session=secret";
const track = mock((..._args: unknown[]) => {});
const click = (button = 0) =>
  ({
    button,
    preventDefault: () => {
      throw new Error("Tracking must not cancel navigation");
    },
  }) as unknown as MouseEvent<HTMLAnchorElement>;

const originalWindow = globalThis.window;
const setWindow = (value: unknown) =>
  Object.defineProperty(globalThis, "window", {
    value,
    configurable: true,
    writable: true,
  });

beforeEach(() => {
  links = [];
  track.mockClear();
  renderToStaticMarkup(
    <MovieCard
      date="2099-12-27"
      movie={{
        movieId: 1,
        name: "Dune",
        coverUrl: null,
        showingsCount: 2,
        cinemas: [
          {
            cinema: {
              id: 42,
              slug: "mitte",
              name: "Kino Mitte",
              city: { slug: "berlin", name: "Berlin" },
            },
            showings: [bookingUrl, null].map((url, id) => ({
              id,
              dateTime: "2099-12-27T19:00:00Z",
              timeZone: "Europe/Berlin",
              bookingUrl: url,
            })),
          },
        ],
      }}
    />,
  );
  setWindow({ umami: { track } });
});
afterEach(() => setWindow(originalWindow));

const ticketLink = () => links.find((link) => link.href === bookingUrl)!;

test("primary and middle clicks each send one event without URL, title or cinema", () => {
  ticketLink().onClick?.(click());
  expect(track.mock.calls).toEqual([
    ["ticket-click", { placement: "showing" }],
  ]);
  ticketLink().onAuxClick?.(click(1));
  expect(track.mock.calls).toEqual([
    ["ticket-click", { placement: "showing" }],
    ["ticket-click", { placement: "showing" }],
  ]);
});

test("right clicks and other listing links send nothing", () => {
  ticketLink().onAuxClick?.(click(2));
  const others = links.filter((link) => link.href !== bookingUrl);
  expect(others.length).toBeGreaterThan(0);
  for (const link of others) {
    link.onClick?.(click());
    link.onAuxClick?.(click(1));
  }
  expect(track).not.toHaveBeenCalled();
});

test("a missing Umami script is harmless, and Umami's own click handling stays off", () => {
  setWindow({});
  expect(() => ticketLink().onClick?.(click())).not.toThrow();
  // Umami would cancel the click and redirect after its request settles.
  expect(Object.keys(ticketLink()).join()).not.toContain("data-umami");
});
