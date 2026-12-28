/** Keep sale and reservation separate. A closed sale doesn't mean sold out. */
export function ticketLabels(
  bookable?: boolean,
  reservable?: boolean,
  low?: boolean,
) {
  const labels: string[] = [];
  if (bookable === true) labels.push("Online buchbar");
  if (bookable === false) labels.push("Online nicht buchbar");
  if (reservable === true) labels.push("Reservierbar");
  if (low === true && (bookable === true || reservable === true))
    labels.push("Wenige Plätze");
  return labels;
}
