/** Shared server-side API shapes. */

export type DestinationHealth =
  | "healthy"
  | "degraded"
  | "failing"
  | "paused"
  | "idle";
