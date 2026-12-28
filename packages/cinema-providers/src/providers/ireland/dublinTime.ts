import { parseWallTime } from "@waslaeuftin/cinema-providers/internal/providers/parseWallTime";

export function dublinTime(value: string): Date {
  return parseWallTime(value, "Europe/Dublin");
}
