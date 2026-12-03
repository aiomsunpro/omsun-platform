// Field mode: today's route, location, navigation and shop leads that keep
// working on weak village networks (saved on the phone and sent later).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";
import * as Location from "expo-location";
import { Linking, Platform } from "react-native";
import { errorText, supabase } from "./supabase";

export const FIELD_ROLES = ["sales_executive", "manager", "owner"];
export const LEAD_PHOTOS_BUCKET = "lead-photos";

export type StopStatus = "pending" | "done" | "partial" | "skipped";

export type Village = { id: string; name: string; taluka: string | null; district: string | null; lat: number | null; lng: number | null };

export type RouteStop = {
  id: string;
  route_id: string;
  stop_order: number;
  status: StopStatus;
  note: string | null;
  arrived_at: string | null;
  finished_at: string | null;
  village: Village;
  leads: { count: number }[];
};

export type FieldRoute = {
  id: string;
  route_date: string;
  name: string;
  status: "planned" | "in_progress" | "done";
  planned_km: number | null;
  route_stops: RouteStop[];
};

export type Position = { lat: number; lng: number; accuracy: number | null };

/** Today's date in India, as YYYY-MM-DD. */
export function todayIST() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** The phone's location, or null when it is off or not allowed. Waits at most ~15 seconds. */
export async function getPosition(): Promise<Position | null> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), 15000)),
    ]);
    const p = fix ?? (await Location.getLastKnownPositionAsync());
    return p ? { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? null } : null;
  } catch {
    return null;
  }
}

function placeQuery(v: Village) {
  return v.lat != null && v.lng != null
    ? `${v.lat},${v.lng}`
    : encodeURIComponent([v.name, v.taluka, v.district, "Maharashtra"].filter(Boolean).join(", "));
}

/**
 * Opens Google Maps with directions through the given villages, in order.
 * Google Maps links take up to 9 stops on the way, so a long route goes in parts.
 */
export function navigate(villages: Village[]) {
  if (!villages.length) return;
  const route = villages.slice(0, 10);
  const destination = route[route.length - 1];
  const waypoints = route.slice(0, -1).map(placeQuery).join("|");
  const url =
    `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${placeQuery(destination)}` +
    (waypoints ? `&waypoints=${waypoints}` : "");
  Linking.openURL(url).catch(() => {});
}

// ---------------------------------------------------------------------------
// Shop leads, saved on the phone first
// ---------------------------------------------------------------------------

export type NewLead = {
  client_id: string;
  shop_name: string;
  full_name: string;
  mobile: string;
  business_type: string | null;
  stage: "interested" | "follow_up" | "not_interested";
  next_follow_up_on: string | null;
  notes: string | null;
  route_stop_id: string | null;
  lat: number | null;
  lng: number | null;
  gps_accuracy_m: number | null;
  /** Photo on the phone, sent with the lead. */
  photo_uri: string | null;
  saved_at: string;
  /** Last reason it could not be sent (shown to the member). */
  last_error?: string | null;
};

const QUEUE_KEY = "omsun.field.queue";
let flushing: Promise<number> | null = null;

/** Random id the database uses to spot the same lead sent twice. */
export function newId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export async function pendingLeads(): Promise<NewLead[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) ?? "[]");
  } catch {
    return [];
  }
}

async function writeQueue(q: NewLead[]) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(q));
}

/** Keeps the photo in the app's own folder, so the phone doesn't clear it before it is sent. */
function keepPhoto(uri: string | null, id: string) {
  if (!uri || Platform.OS === "web") return uri;
  try {
    const dest = new File(Paths.document, `lead-${id}.jpg`);
    if (!dest.exists) new File(uri).copySync(dest);
    return dest.uri;
  } catch {
    return uri;
  }
}

function dropPhoto(uri: string | null) {
  if (!uri || Platform.OS === "web" || !uri.includes("/lead-")) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

const looksOffline = (msg: string) => /network|fetch|timeout|timed out|abort|connection|offline/i.test(msg);

async function send(lead: NewLead, uid: string) {
  let photo_path: string | null = null;
  if (lead.photo_uri) {
    photo_path = `${uid}/${lead.client_id}.jpg`;
    const body = await (await fetch(lead.photo_uri)).arrayBuffer();
    const { error } = await supabase.storage.from(LEAD_PHOTOS_BUCKET).upload(photo_path, body, { contentType: "image/jpeg" });
    // Already there from an earlier try that lost the connection: fine.
    if (error && !/exists|duplicate/i.test(errorText(error))) throw error;
  }
  const { error } = await supabase.from("leads").insert({
    lead_type: "retailer",
    client_id: lead.client_id,
    shop_name: lead.shop_name,
    full_name: lead.full_name || lead.shop_name,
    mobile: lead.mobile,
    business_type: lead.business_type,
    stage: lead.stage,
    next_follow_up_on: lead.next_follow_up_on,
    notes: lead.notes,
    route_stop_id: lead.route_stop_id,
    lat: lead.lat,
    lng: lead.lng,
    gps_accuracy_m: lead.gps_accuracy_m,
    photo_path,
    source: "field_visit",
    assigned_to: uid,
  });
  // Saved by an earlier try whose answer never arrived.
  if (error && !(error.code === "23505" && /client_id/.test(error.message))) throw error;
}

/**
 * Saves a lead: sends it now, or keeps it on the phone when there is no network.
 * Returns "sent" or "queued"; throws for a real problem (for example a wrong value).
 */
export async function saveLead(lead: NewLead): Promise<"sent" | "queued"> {
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id;
  const kept = { ...lead, photo_uri: keepPhoto(lead.photo_uri, lead.client_id) };
  if (uid) {
    try {
      await send(kept, uid);
      dropPhoto(kept.photo_uri);
      return "sent";
    } catch (e) {
      if (!looksOffline(errorText(e))) throw e;
    }
  }
  await writeQueue([...(await pendingLeads()), kept]);
  return "queued";
}

/** Sends leads waiting on the phone. Returns how many are still waiting. */
export function flushLeads(): Promise<number> {
  flushing ??= (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user.id;
      const queue = await pendingLeads();
      if (!uid || !queue.length) return queue.length;
      const left: NewLead[] = [];
      for (const lead of queue) {
        try {
          await send(lead, uid);
          dropPhoto(lead.photo_uri);
        } catch (e) {
          left.push({ ...lead, last_error: errorText(e) });
        }
      }
      await writeQueue(left);
      return left.length;
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** Removes a waiting lead the member decided not to send. */
export async function discardLead(clientId: string) {
  const queue = await pendingLeads();
  queue.filter((l) => l.client_id === clientId).forEach((l) => dropPhoto(l.photo_uri));
  await writeQueue(queue.filter((l) => l.client_id !== clientId));
}

export type SimilarShop = {
  kind: "lead" | "retailer";
  id: string;
  shop_name: string | null;
  owner_name: string | null;
  mobile: string;
  village: string | null;
  added_by: string | null;
  added_on: string | null;
  stage: string | null;
  distance_m: number | null;
  reason: "same_mobile" | "nearby";
};

/** Shops already known with this mobile number or right next to this spot. Empty when offline. */
export async function findSimilarShops(mobile: string, pos: Position | null): Promise<SimilarShop[]> {
  const { data, error } = await supabase.rpc("find_similar_shops", {
    p_mobile: mobile || null,
    p_lat: pos?.lat ?? null,
    p_lng: pos?.lng ?? null,
  });
  return error ? [] : ((data ?? []) as SimilarShop[]);
}
