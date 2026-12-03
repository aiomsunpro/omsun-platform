import Link from "next/link";
import { CalendarPlus, MapPinned } from "lucide-react";
import { can, requireStaff } from "@/lib/auth";
import { addDays, todayIST, validDate } from "@/lib/dates";
import { ROUTE_STATUS, type RouteStatus } from "@/lib/field";
import { Empty, PageTitle, Table } from "@/components/ui";

type Route = {
  id: string;
  route_date: string;
  name: string;
  status: RouteStatus;
  planned_km: number | null;
  member: { full_name: string | null; email: string | null } | null;
  route_stops: { status: string; leads: { count: number }[] }[];
};

export default async function Routes({ searchParams }: { searchParams: Promise<{ date?: string; saved?: string }> }) {
  const { supabase, profile } = await requireStaff(["owner", "manager", "sales_executive"]);
  const office = can(profile, "owner", "manager");
  const sp = await searchParams;
  const today = todayIST();
  const date = validDate(sp.date, today);

  const { data, error } = await supabase
    .from("field_routes")
    .select("id, route_date, name, status, planned_km, member:profiles!field_routes_assigned_to_fkey(full_name, email), route_stops(status, leads(count))")
    .eq("route_date", date)
    .order("name")
    .returns<Route[]>();
  const routes = data ?? [];

  return (
    <>
      <PageTitle title="Field Routes">
        {office && (
          <div className="flex gap-2">
            <Link href="/admin/villages" className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-4 py-2 text-sm font-medium text-blue-800 hover:bg-blue-50">
              <MapPinned className="h-4 w-4" aria-hidden /> Villages
            </Link>
            <Link href="/admin/routes/plan" className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">
              <CalendarPlus className="h-4 w-4" aria-hidden /> Plan routes
            </Link>
          </div>
        )}
      </PageTitle>
      {sp.saved && <p className="mb-3 rounded-md bg-green-50 p-3 text-sm text-green-800">{sp.saved} routes saved. Members see them in OMSUN Mitra on their day.</p>}
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Link href={`/admin/routes?date=${addDays(date, -1)}`} className="rounded-md border px-3 py-1.5 hover:bg-slate-50">← Previous day</Link>
        <form className="flex items-center gap-2">
          <input type="date" name="date" defaultValue={date} className="rounded-md border px-2 py-1.5" />
          <button className="rounded-md border px-3 py-1.5 hover:bg-slate-50">Show</button>
        </form>
        <Link href={`/admin/routes?date=${addDays(date, 1)}`} className="rounded-md border px-3 py-1.5 hover:bg-slate-50">Next day →</Link>
        {date !== today && <Link href="/admin/routes" className="text-blue-700 underline">Today</Link>}
      </div>
      {error && <p className="text-sm text-red-700">{error.message}</p>}
      {routes.length === 0 ? (
        <Empty>No routes on this day.</Empty>
      ) : (
        <Table head={["Route", "Member", "Villages", "Done / Partial / Skipped", "Shop Leads", "Km Planned", "Status"]}>
          {routes.map((r) => {
            const n = (s: string) => r.route_stops.filter((x) => x.status === s).length;
            const leads = r.route_stops.reduce((a, s) => a + (s.leads[0]?.count ?? 0), 0);
            const [label, color] = ROUTE_STATUS[r.status];
            return (
              <tr key={r.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/routes/${r.id}`} className="font-medium text-blue-700 underline">{r.name}</Link>
                </td>
                <td className="px-4 py-3">{r.member?.full_name || r.member?.email || <span className="text-orange-700">Nobody</span>}</td>
                <td className="px-4 py-3">{r.route_stops.length}</td>
                <td className="px-4 py-3">{n("done")} / {n("partial")} / {n("skipped")}</td>
                <td className="px-4 py-3">{leads}</td>
                <td className="px-4 py-3">{r.planned_km ?? "—"}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${color}`}>{label}</span></td>
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}
