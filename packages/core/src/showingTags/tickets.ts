// Only whole screening labels qualify. A surcharge, saving, or restricted
// tariff such as "Kinder 5 €" must never become the public admission price.
const admission =
  /^(?:Eintritt(?:spreis)?|Ticketpreis):\s*((?:ab )?(?!0,00)\d{1,3},\d{2}\s*€)$/i;

export const TICKET_OPTIONS: readonly string[] = [
  "Online buchbar",
  "Reservierbar",
  "Preis angegeben",
];

export function screeningTickets(labels: string[]) {
  const prices = new Set<string>();
  const notes: string[] = [];
  const statuses = new Set<string>();
  for (const raw of labels) {
    const label = raw.trim();
    if (
      /^(Online buchbar|Online nicht buchbar|Reservierbar|Wenige Plätze|Ausverkauft)$/i.test(
        label,
      )
    ) {
      statuses.add(label.toLowerCase());
      continue;
    }
    if (/^(?:Eintritt frei|Freier Eintritt)$/i.test(label)) {
      prices.add("Eintritt frei");
      continue;
    }
    const price = admission.exec(label)?.[1];
    if (price) prices.add(price.replace(/\s*€$/, " €"));
    else notes.push(raw);
  }
  const soldOut = statuses.has("ausverkauft");
  const closed = statuses.has("online nicht buchbar");
  const bookable = !soldOut && !closed && statuses.has("online buchbar");
  const reservable = !soldOut && statuses.has("reservierbar");
  const low =
    !soldOut && (!closed || reservable) && statuses.has("wenige plätze");
  const availability: string[] = [];
  if (soldOut) availability.push("Ausverkauft");
  if (low) availability.push("Wenige Plätze");
  if (bookable) availability.push("Online buchbar");
  if (reservable) availability.push("Reservierbar");
  if (closed && !soldOut) availability.push("Online nicht buchbar");
  // Conflicting prices stay visible as notes, never as a made-up minimum.
  if (prices.size > 1) notes.push(...prices);
  return {
    availability,
    price: prices.size === 1 ? [...prices][0] : null,
    notes,
  };
}
