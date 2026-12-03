import Link from "next/link";
import { notFound } from "next/navigation";
import { can, requireStaff } from "@/lib/auth";
import { mapLink, routeLinks } from "@/lib/villages";
import { ROUTE_STATUS, STOP_STATUS, type RouteStatus, type StopStatus } from "@/lib/field";
import { STAGE_LABEL, type LeadStage } from "@/lib/leads";
import { ActionForm } from "@/components/action-form";
import { Card, Field, inputClass, PageTitle, Table } from "@/components/ui";
import { deleteRoute, removeStop, updateRoute } from "../actions";

type Stop = {
  id: string;
  stop_order: number;
  status: StopStatus;
  note: string | null;
  arrived_at: string | null;
  finished_at: string | null;
  village: { name: string; taluka: string | null; district: string | null; lat: number | null; lng: number | null };
  leads: { id: string; shop_name: string | null; full_name: string; mobile: string; stage: LeadStage; duplicate_of: string | null }[];
};

const time = (t: string | null) =>
  t ? new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";

export default async function RouteDetail({ params }: { params: Promise<{ id: string }> }) {
  const { supabase, profile } = await requireStaff(["owner", "manager", "sales_executive"]);
  const office = can(profile, "owner", "manager");
  const { id } = await params;
  const [{ data: route }, { data: stops }, { data: members }] = await Promise.all([
    supabase.from("field_routes").select("id, route_date, name, status, planned_km, assigned_to").eq("id", id).maybeSingle(),
    supabase
      .from("route_stops")
      .select("id, stop_order, status, note, arrived_at, finished_at, village:villages(name, taluka, district, lat, lng), leads(id, shop_name, full_name, mobile, stage, duplicate_of)")
      .eq("route_id", id)
      .order("stop_order")
      .returns<Stop[]>(),
    office
      ? supabase.from("profiles").select("id, full_name, email").in("role", ["sales_executive", "manager"]).eq("is_active", true).order("full_name")
      : Promise.resolve({ data: [] }),
  ]);
  if (!route) notFound();
  const [label, color] = ROUTE_STATUS[route.status as RouteStatus];
  const allStops = stops ?? [];
  const leadCount = allStops.reduce((a, s) => a + s.leads.length, 0);
  const directions = routeLinks(allStops.map((s) => s.village));

  return (
    <>
      <PageTitle title={route.name}>
        <Link href={`/admin/routes?date=${route.route_date}`} className="text-sm text-blue-700 underline">All routes that day</Link>
      </PageTitle>
      <p className="mb-4 text-sm text-slate-600">
        <span className={`mr-2 rounded-full px-2.5 py-0.5 text-xs font-medium ${color}`}>{label}</span>
        {allStops.length} villages · {leadCount} shop leads · {route.planned_km ?? "—"} km planned
      </p>
      {directions.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          {directions.map((href, i) => (
            <a key={href} href={href} target="_blank" rel="noreferrer" className="rounded-md bg-green-700 px-3 py-2 font-medium text-white hover:bg-green-800">
              {directions.length === 1 ? "Open Route In Google Maps" : `Google Maps: Villages ${i * 10 + 1}–${Math.min((i + 1) * 10, allStops.length)}`}
            </a>
          ))}
          <span className="text-slate-500">Starts from where you are. Share the link on WhatsApp to send it to a phone.</span>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Table head={["#", "Village", "Status", "Shops Pitched", ""]}>
            {allStops.map((s) => {
              const [sl, sc] = STOP_STATUS[s.status];
              return (
                <tr key={s.id}>
                  <td className="px-4 py-3 text-slate-500">{s.stop_order}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{s.village.name}</div>
                    {s.village.lat != null && s.village.lng != null && (
                      <a href={mapLink(s.village.lat, s.village.lng)} target="_blank" rel="noreferrer" className="text-xs text-blue-700 underline">Map</a>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${sc}`}>{sl}</span>
                    {(s.arrived_at || s.finished_at) && (
                      <div className="mt-1 text-xs text-slate-500">{[time(s.arrived_at), time(s.finished_at)].filter(Boolean).join(" – ")}</div>
                    )}
                    {s.note && <div className="mt-1 text-xs text-slate-600">{s.note}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {s.leads.length === 0
                      ? "—"
                      : s.leads.map((l) => (
                          <div key={l.id}>
                            <Link href={`/admin/leads/${l.id}`} className="text-blue-700 underline">{l.shop_name || l.full_name}</Link>{" "}
                            <span className="text-slate-500">{STAGE_LABEL[l.stage]}</span>
                            {l.duplicate_of && <span className="ml-1 text-orange-700">(repeat number)</span>}
                          </div>
                        ))}
                  </td>
                  <td className="px-4 py-3">
                    {office && s.status === "pending" && s.leads.length === 0 && (
                      <ActionForm action={removeStop} submitLabel="Remove" variant="danger">
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="route_id" value={route.id} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        </div>
        {office && (
          <div className="space-y-6">
            <Card title="Change Route">
              <ActionForm action={updateRoute} submitLabel="Save">
                <input type="hidden" name="id" value={route.id} />
                <Field label="Name">
                  <input name="name" required defaultValue={route.name} className={inputClass} />
                </Field>
                <Field label="Day">
                  <input name="route_date" type="date" required defaultValue={route.route_date} className={inputClass} />
                </Field>
                <Field label="Member">
                  <select name="assigned_to" defaultValue={route.assigned_to ?? ""} className={inputClass}>
                    <option value="">Nobody yet</option>
                    {(members ?? []).map((m) => (
                      <option key={m.id} value={m.id}>{m.full_name || m.email}</option>
                    ))}
                  </select>
                </Field>
              </ActionForm>
            </Card>
            {leadCount === 0 && (
              <Card title="Delete Route">
                <ActionForm action={deleteRoute} submitLabel="Delete this route" variant="danger">
                  <input type="hidden" name="id" value={route.id} />
                  <input type="hidden" name="route_date" value={route.route_date} />
                  <p className="text-sm text-slate-600">Its villages become free to plan again.</p>
                </ActionForm>
              </Card>
            )}
          </div>
        )}
      </div>
    </>
  );
}
