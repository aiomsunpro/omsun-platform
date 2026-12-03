import Link from "next/link";
import { MapPin, Search } from "lucide-react";
import { can, requireStaff } from "@/lib/auth";
import { mapLink } from "@/lib/villages";
import { ActionForm } from "@/components/action-form";
import { Card, Empty, Field, inputBase, inputClass, PageTitle, Table } from "@/components/ui";
import { importVillages, setVillageActive, setVillageLocation } from "./actions";
import { FindLocations } from "./find-locations";

type Supabase = Awaited<ReturnType<typeof requireStaff>>["supabase"];
type Place = { district: string | null; taluka: string | null; lat: number | null };

/** Every active village's district and taluka. The database sends at most 1,000 rows at a time, so read in pages. */
async function allPlaces(supabase: Supabase) {
  const out: Place[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data } = await supabase.from("villages").select("district, taluka, lat").eq("is_active", true).order("id").range(from, from + 999);
    out.push(...((data ?? []) as Place[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

type Village = {
  id: string;
  name: string;
  taluka: string | null;
  district: string | null;
  pincode: string | null;
  lat: number | null;
  lng: number | null;
  location_source: string | null;
  is_active: boolean;
};

const SOURCE: Record<string, string> = { upload: "From file", lookup: "Map lookup", manual: "Typed in", visit: "From first visit" };

export default async function Villages({
  searchParams,
}: {
  searchParams: Promise<{ district?: string; taluka?: string; q?: string; missing?: string }>;
}) {
  const { supabase, profile } = await requireStaff(["owner", "manager", "sales_executive"]);
  const office = can(profile, "owner", "manager");
  const sp = await searchParams;
  const term = (sp.q ?? "").trim().replace(/[%,()]/g, "");

  let query = supabase
    .from("villages")
    .select("id, name, taluka, district, pincode, lat, lng, location_source, is_active")
    .order("district")
    .order("taluka")
    .order("name")
    .limit(500);
  if (sp.district) query = query.eq("district", sp.district);
  if (sp.taluka) query = query.eq("taluka", sp.taluka);
  if (term) query = query.ilike("name", `%${term}%`);
  if (sp.missing) query = query.is("lat", null);
  const [{ data, error }, places, { count: total }, { count: missing }] = await Promise.all([
    query.returns<Village[]>(),
    allPlaces(supabase),
    supabase.from("villages").select("id", { count: "exact", head: true }).eq("is_active", true),
    supabase.from("villages").select("id", { count: "exact", head: true }).eq("is_active", true).is("lat", null),
  ]);
  const villages = data ?? [];
  // Villages in the current filter that still have no location (for the lookup button).
  let missingQuery = supabase.from("villages").select("id, name, taluka, district").eq("is_active", true).is("lat", null).order("taluka").order("name").limit(2000);
  if (sp.district) missingQuery = missingQuery.eq("district", sp.district);
  if (sp.taluka) missingQuery = missingQuery.eq("taluka", sp.taluka);
  if (term) missingQuery = missingQuery.ilike("name", `%${term}%`);
  const { data: missingRows } = office ? await missingQuery : { data: [] };
  const districts = [...new Set(places.map((p) => p.district).filter(Boolean))].sort() as string[];
  const talukas = [
    ...new Set(places.filter((p) => !sp.district || p.district === sp.district).map((p) => p.taluka).filter(Boolean)),
  ].sort() as string[];

  const filtered = !!(sp.district || sp.taluka || term || sp.missing);
  const summary = new Map<string, { district: string; taluka: string; count: number; located: number }>();
  for (const p of places) {
    const key = `${p.district ?? ""}|${p.taluka ?? ""}`;
    const row = summary.get(key) ?? { district: p.district ?? "", taluka: p.taluka ?? "", count: 0, located: 0 };
    row.count++;
    if (p.lat != null) row.located++;
    summary.set(key, row);
  }
  const talukaRows = [...summary.values()].sort((a, b) => a.district.localeCompare(b.district) || a.taluka.localeCompare(b.taluka));

  return (
    <>
      <PageTitle title="Villages">
        <Link href="/admin/routes" className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">
          Field Routes
        </Link>
      </PageTitle>
      <p className="mb-4 text-sm text-slate-600">
        {total ?? 0} villages.{" "}
        {missing ? (
          <>
            <Link href="/admin/villages?missing=1" className="font-medium text-orange-700 underline">
              {missing} have no map location
            </Link>{" "}
            and can&apos;t be put on a route until they do. A member&apos;s first check-in there also saves it.
          </>
        ) : (
          "Every village has a map location."
        )}
      </p>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-3 xl:col-span-2">
          <form className="flex flex-wrap items-end gap-2">
            <select name="district" defaultValue={sp.district ?? ""} className={inputBase}>
              <option value="">All districts</option>
              {districts.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <select name="taluka" defaultValue={sp.taluka ?? ""} className={inputBase}>
              <option value="">All talukas</option>
              {talukas.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input name="q" defaultValue={sp.q} placeholder="Village name" className={inputBase} />
            <label className="flex items-center gap-1 text-sm text-slate-700">
              <input type="checkbox" name="missing" value="1" defaultChecked={!!sp.missing} /> No location only
            </label>
            <button className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white">
              <Search className="h-4 w-4" aria-hidden /> Show
            </button>
          </form>
          {error && <p className="text-sm text-red-700">{error.message}</p>}
          {office && <FindLocations key={`${sp.district}-${sp.taluka}-${term}`} missing={missingRows ?? []} />}
          {!filtered && talukaRows.length > 0 ? (
            <Table head={["District", "Taluka", "Villages", "With Map Location"]}>
              {talukaRows.map((t) => (
                <tr key={`${t.district}|${t.taluka}`}>
                  <td className="px-4 py-3">{t.district || "—"}</td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/villages?${new URLSearchParams({ district: t.district, taluka: t.taluka })}`}
                      className="font-medium text-blue-700 underline"
                    >
                      {t.taluka || "No taluka"}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{t.count}</td>
                  <td className={`px-4 py-3 ${t.located < t.count ? "text-orange-700" : "text-green-700"}`}>{t.located}</td>
                </tr>
              ))}
            </Table>
          ) : villages.length === 0 ? (
            <Empty>No villages here yet. Upload your village list on the right.</Empty>
          ) : (
            <Table head={["Village", "Taluka / District", "Map Location", ""]}>
              {villages.map((v) => (
                <tr key={v.id} className={v.is_active ? "" : "text-slate-400"}>
                  <td className="px-4 py-3">
                    <div className="font-medium">{v.name}</div>
                    {v.pincode && <div className="text-xs text-slate-500">PIN {v.pincode}</div>}
                    {!v.is_active && <div className="text-xs">Not in use</div>}
                  </td>
                  <td className="px-4 py-3">
                    {v.taluka || "—"}
                    <div className="text-xs text-slate-500">{v.district}</div>
                  </td>
                  <td className="px-4 py-3">
                    {v.lat != null && v.lng != null ? (
                      <a href={mapLink(v.lat, v.lng)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-700 underline">
                        <MapPin className="h-3.5 w-3.5" aria-hidden /> Open map
                      </a>
                    ) : (
                      <span className="text-orange-700">Missing</span>
                    )}
                    {v.location_source && <div className="text-xs text-slate-500">{SOURCE[v.location_source]}</div>}
                    {office && (
                      <div className="mt-2">
                        <ActionForm action={setVillageLocation} submitLabel="Save" variant="secondary" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={v.id} />
                          <input
                            name="location"
                            placeholder="Google Maps link or 17.80, 76.61"
                            defaultValue={v.lat != null ? `${v.lat}, ${v.lng}` : ""}
                            className={`${inputBase} w-56`}
                          />
                        </ActionForm>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {office && (
                      <ActionForm action={setVillageActive} submitLabel={v.is_active ? "Not in use" : "Use again"} variant="secondary">
                        <input type="hidden" name="id" value={v.id} />
                        <input type="hidden" name="active" value={v.is_active ? "no" : "yes"} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
          {filtered && villages.length === 500 && <p className="text-sm text-slate-500">Showing the first 500. Pick a taluka to see the rest.</p>}
        </div>

        {office && (
          <Card title="Upload Village List">
            <ActionForm action={importVillages} submitLabel="Add villages">
              <p className="text-sm text-slate-600">
                A CSV file, or copy the rows from Excel and paste them below. The first row names the columns:
                <code className="mx-1">Village, Taluka, District</code>and, if you have them,
                <code className="mx-1">PIN, Latitude, Longitude</code>. Villages already in the list are not added twice.
              </p>
              <Field label="CSV File">
                <input type="file" name="file" accept=".csv,.txt,text/csv,text/plain" className="text-sm" />
              </Field>
              <Field label="Or Paste The List">
                <textarea name="pasted" rows={6} placeholder={"Village\tTaluka\tDistrict\nNaichakur\tOmerga\tDharashiv"} className={inputClass} />
              </Field>
              <p className="text-xs text-slate-500">Just village names, one per line? Fill these in for all of them:</p>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Taluka">
                  <input name="default_taluka" className={inputClass} />
                </Field>
                <Field label="District">
                  <input name="default_district" className={inputClass} />
                </Field>
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
