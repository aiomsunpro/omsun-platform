// Labels and colours for field routes and their village stops.

export type RouteStatus = "planned" | "in_progress" | "done";
export type StopStatus = "pending" | "done" | "partial" | "skipped";

export const ROUTE_STATUS: Record<RouteStatus, [string, string]> = {
  planned: ["Planned", "bg-slate-100 text-slate-700"],
  in_progress: ["On the road", "bg-yellow-100 text-yellow-800"],
  done: ["Done", "bg-green-100 text-green-800"],
};

export const STOP_STATUS: Record<StopStatus, [string, string]> = {
  pending: ["Pending", "bg-slate-100 text-slate-700"],
  done: ["Done", "bg-green-100 text-green-800"],
  partial: ["Partial", "bg-yellow-100 text-yellow-800"],
  skipped: ["Skipped", "bg-red-100 text-red-800"],
};
