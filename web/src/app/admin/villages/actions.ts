"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { field } from "@/lib/form";
import { parseLocation, parseVillageSheet } from "@/lib/villages";
import type { ActionState } from "@/lib/types";

export async function importVillages(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const file = f.get("file");
  let text = field(f, "pasted");
  if (file instanceof File && file.size > 0) {
    if (file.size > 2_000_000) return { error: "File is too big. Split it into parts under 2 MB." };
    text = await file.text();
  }
  if (!text) return { error: "Choose a CSV file or paste the list." };
  const { rows, problem } = parseVillageSheet(text, {
    taluka: field(f, "default_taluka"),
    district: field(f, "default_district"),
  });
  if (problem) return { error: problem };
  const { data, error } = await supabase.rpc("import_villages", { p_rows: rows }).single<{ added: number; updated: number }>();
  if (error) return { error: error.message };
  revalidatePath("/admin/villages");
  return { ok: `${data.added} villages added, ${data.updated} already there and updated.` };
}

export async function setVillageLocation(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const raw = field(f, "location");
  const loc = raw ? parseLocation(raw) : null;
  if (raw && !loc) return { error: "Paste a Google Maps link or type it like 17.8061, 76.6105." };
  const { error } = await supabase
    .from("villages")
    .update(loc ? { ...loc, location_source: "manual" } : { lat: null, lng: null, location_source: null })
    .eq("id", field(f, "id"));
  if (error) return { error: error.message };
  revalidatePath("/admin/villages");
  return { ok: "Saved." };
}

/** Saves locations found by the OpenStreetMap lookup; never overwrites a location already set. */
export async function saveLookedUpLocations(rows: { id: string; lat: number; lng: number }[]): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  for (const r of rows.slice(0, 50)) {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lng) || Math.abs(r.lat) > 90 || Math.abs(r.lng) > 180) continue;
    const { error } = await supabase
      .from("villages")
      .update({ lat: r.lat, lng: r.lng, location_source: "lookup" })
      .eq("id", r.id)
      .is("lat", null);
    if (error) return { error: error.message };
  }
  return { ok: "Saved." };
}

export async function setVillageActive(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const { error } = await supabase.from("villages").update({ is_active: field(f, "active") === "yes" }).eq("id", field(f, "id"));
  if (error) return { error: error.message };
  revalidatePath("/admin/villages");
  return { ok: "Updated." };
}
