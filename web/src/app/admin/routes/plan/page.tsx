import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { addDays, todayIST, validDate } from "@/lib/dates";
import { planRoutes, type Place } from "@/lib/route-plan";
import { ActionForm } from "@/components/action-form";
import { Card, Empty, Field, inputClass, PageTitle, Table } from "@/components/ui";
import { savePlan } from "../actions";

type Params = {
  district?: string;
  taluka?: string;
  per_day?: string;
  start?: string;
  gap?: string;
  sunday?: string;
  m?: string | string[];
};

const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const isSunday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;

// Office picks an area, how many villages a day and who goes; the page splits the
// villages into daily routes, orders each one, and saves them on "Save".
export default async function PlanRoutes({ searchParams }: { searchParams: Promise<Params> }) {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const sp = await searchParams;
  const today = todayIST();
  const start = validDate(sp.start, addDays(today, 1));
  const perDay = Math.min(60, Math.max(3, Number(sp.per_day) || 25));
  const gap = Math.min(365, Math.max(0, Number(sp.gap ?? 30) || 0));
  const chosen = ([] as string[]).concat(sp.m ?? []);
  const ready = !!sp.per_day && chosen.length > 0;

  const [{ data: members }, { data: places }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email")
      .in("role", ["sales_executive", "manager"])
      .eq("is_active", true)
      .order("full_name"),
    supabase.from("villages").select("district, taluka").eq("is_active", true).limit(10000),
  ]);
  const districts = [...new Set((places ?? []).map((p) => p.district).filter(Boolean))].sort() as string[];
  const talukas = [
    ...new Set((places ?? []).filter((p) => !sp.district || p.district === sp.district).map((p) => p.taluka).filter(Boolean)),
  ].sort() as string[];
  const memberName = new Map((members ?? []).map((m) => [m.id, m.full_name || m.email || "Member"]));

  let plan: { route_date: string; name: string; assigned_to: string; planned_km: number; village_ids: string[]; names: string[] }[] = [];
  let noLocation = 0;
  let recentlyVisited = 0;
  let problem: string | null = null;
  if (ready) {
    let q = supabase.from("villages").select("id, name, lat, lng").eq("is_active", true).limit(5000);
    if (sp.district) q = q.eq("district", sp.district);
    if (sp.taluka) q = q.eq("taluka", sp.taluka);
    const [{ data: villages, error }, { data: recent }] = await Promise.all([
      q,
      gap
        ? supabase.from("route_stops").select("village_id, field_routes!inner(route_date)").gte("field_routes.route_date", addDays(start, -gap)).limit(20000)
        : Promise.resolve({ data: [] as { village_id: string }[] }),
    ]);
    if (error) problem = error.message;
    const skip = new Set((recent ?? []).map((r) => r.village_id));
    const usable: Place[] = [];
    for (const v of villages ?? []) {
      if (skip.has(v.id)) recentlyVisited++;
      else if (v.lat == null || v.lng == null) noLocation++;
      else usable.push({ id: v.id, name: v.name, lat: v.lat, lng: v.lng });
    }
    const routes = planRoutes(usable, perDay);
    // day by day: each member gets one route a day
    let day = start;
    plan = routes.map((r, i) => {
      if (i > 0 && i % chosen.length === 0) day = addDays(day, 1);
      while (!sp.sunday && isSunday(day)) day = addDays(day, 1);
      const who = chosen[i % chosen.length];
      return {
        route_date: day,
        name: `${sp.taluka || sp.district || "Route"} ${i + 1}`,
        assigned_to: who,
        planned_km: r.km,
        village_ids: r.stops.map((s) => s.id),
        names: r.stops.map((s) => s.name),
      };
    });
  }

  return (
    <>
      <PageTitle title="Plan Routes">
        <Link href="/admin/routes" className="text-sm text-blue-700 underline">
          Back to routes
        </Link>
      </PageTitle>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card title="1. Area And Team">
          <form className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="District">
                <select name="district" defaultValue={sp.district ?? ""} className={inputClass}>
                  <option value="">All</option>
                  {districts.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </Field>
              <Field label="Taluka">
                <select name="taluka" defaultValue={sp.taluka ?? ""} className={inputClass}>
                  <option value="">All</option>
                  {talukas.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
              <Field label="Villages Per Day">
                <input name="per_day" type="number" min={3} max={60} defaultValue={perDay} className={inputClass} />
              </Field>
              <Field label="First Day">
                <input name="start" type="date" min={today} defaultValue={start} className={inputClass} />
              </Field>
            </div>
            <Field label="Leave Out Villages Visited In The Last (Days)">
              <input name="gap" type="number" min={0} max={365} defaultValue={gap} className={inputClass} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="sunday" value="1" defaultChecked={!!sp.sunday} /> Work on Sundays too
            </label>
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-gray-700">Who Goes</legend>
              {(members ?? []).length === 0 ? (
                <p className="text-sm text-orange-700">
                  No sales executives yet. Give your field team the Sales Executive role on{" "}
                  <Link href="/admin/team" className="underline">Staff Management</Link>.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-1">
                  {(members ?? []).map((m) => (
                    <label key={m.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="m" value={m.id} defaultChecked={chosen.includes(m.id)} />
                      {m.full_name || m.email}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <button className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Make plan</button>
          </form>
        </Card>

        <div className="space-y-3 xl:col-span-2">
          <h2 className="font-semibold text-blue-950">2. Check And Save</h2>
          {problem && <p className="text-sm text-red-700">{problem}</p>}
          {!ready ? (
            <Empty>Pick the area, villages per day and who goes, then press Make plan.</Empty>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                {plan.length} routes over {new Set(plan.map((p) => p.route_date)).size} days,{" "}
                {plan.reduce((s, p) => s + p.village_ids.length, 0)} villages.
                {recentlyVisited > 0 && ` ${recentlyVisited} visited in the last ${gap} days or already planned are left out.`}
                {noLocation > 0 && (
                  <>
                    {" "}
                    <Link href="/admin/villages?missing=1" className="text-orange-700 underline">
                      {noLocation} have no map location
                    </Link>{" "}
                    and are left out.
                  </>
                )}{" "}
                Km is a rough road estimate between the first and last village.
              </p>
              {plan.length === 0 ? (
                <Empty>No villages to plan here.</Empty>
              ) : (
                <>
                  <Table head={["Day", "Member", "Route", "Villages In Order", "Km"]}>
                    {plan.map((r, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap px-4 py-3">{dayName(r.route_date)}</td>
                        <td className="px-4 py-3">{memberName.get(r.assigned_to)}</td>
                        <td className="px-4 py-3">{r.name}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="font-medium text-slate-800">{r.village_ids.length}: </span>
                          {r.names.join(" → ")}
                        </td>
                        <td className="px-4 py-3">{r.planned_km}</td>
                      </tr>
                    ))}
                  </Table>
                  <ActionForm action={savePlan} submitLabel={`Save ${plan.length} routes`}>
                    <input type="hidden" name="plan" value={JSON.stringify(plan.map((r) => ({ route_date: r.route_date, name: r.name, assigned_to: r.assigned_to, planned_km: r.planned_km, village_ids: r.village_ids })))} />
                    <p className="text-sm text-slate-600">You can change the member or day of any route after saving.</p>
                  </ActionForm>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
