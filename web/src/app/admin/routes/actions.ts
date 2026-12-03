"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { field } from "@/lib/form";
import type { ActionState } from "@/lib/types";

type PlanRoute = { route_date: string; name: string; assigned_to: string; planned_km: number; village_ids: string[] };

export async function savePlan(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  let plan: PlanRoute[];
  try {
    plan = JSON.parse(field(f, "plan"));
  } catch {
    return { error: "The plan could not be read. Make the plan again." };
  }
  if (!Array.isArray(plan) || !plan.length) return { error: "There are no routes to save." };
  const { data, error } = await supabase.rpc("save_route_plan", { p_routes: plan });
  if (error) return { error: error.message };
  revalidatePath("/admin/routes");
  redirect(`/admin/routes?date=${plan[0].route_date}&saved=${data}`);
}

export async function updateRoute(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const id = field(f, "id");
  const { error } = await supabase
    .from("field_routes")
    .update({ assigned_to: field(f, "assigned_to") || null, route_date: field(f, "route_date"), name: field(f, "name") })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath(`/admin/routes/${id}`);
  revalidatePath("/admin/routes");
  return { ok: "Route updated." };
}

export async function deleteRoute(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const { error } = await supabase.from("field_routes").delete().eq("id", field(f, "id"));
  if (error) return { error: error.message };
  revalidatePath("/admin/routes");
  redirect(`/admin/routes?date=${field(f, "route_date")}`);
}

export async function removeStop(_: ActionState, f: FormData): Promise<ActionState> {
  const { supabase } = await requireStaff(["owner", "manager"]);
  const { error } = await supabase.from("route_stops").delete().eq("id", field(f, "id"));
  if (error) return { error: error.message };
  revalidatePath(`/admin/routes/${field(f, "route_id")}`);
  return { ok: "Village taken off this route." };
}
