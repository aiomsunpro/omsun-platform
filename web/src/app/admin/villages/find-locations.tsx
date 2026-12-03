"use client";

import { useRef, useState } from "react";
import { saveLookedUpLocations } from "./actions";

type Missing = { id: string; name: string; taluka: string | null; district: string | null };
type Found = { id: string; lat: number; lng: number };
type Hit = { lat: string; lon: string; category?: string; addresstype?: string; type?: string; name?: string };

// Rough district boxes so a lookup never lands a village in the wrong place.
// [west, north, east, south]
const DISTRICT_BOX: Record<string, [number, number, number, number]> = {
  dharashiv: [75.25, 18.8, 76.95, 17.55],
  osmanabad: [75.25, 18.8, 76.95, 17.55],
  latur: [76.15, 18.9, 77.5, 17.8],
};
const MAHARASHTRA: [number, number, number, number] = [72.6, 22.1, 80.9, 15.6];
const PLACE_TYPES = ["village", "hamlet", "town", "suburb", "neighbourhood", "isolated_dwelling", "locality", "administrative"];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clean = (s: string) => s.replace(/\(.*?\)|\[.*?\]/g, " ").replace(/\s+/g, " ").trim();

async function lookUp(v: Missing): Promise<Found | null> {
  const box = DISTRICT_BOX[(v.district ?? "").toLowerCase()] ?? MAHARASHTRA;
  const params = new URLSearchParams({
    format: "jsonv2",
    q: [clean(v.name), v.taluka, v.district, "Maharashtra"].filter(Boolean).join(", "),
    countrycodes: "in",
    viewbox: box.join(","),
    bounded: "1",
    limit: "5",
    "accept-language": "en",
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  if (!res.ok) throw new Error(`OpenStreetMap answered ${res.status}`);
  const hits = (await res.json()) as Hit[];
  const best = hits.find((h) => PLACE_TYPES.includes(h.addresstype ?? h.type ?? "")) ?? null;
  return best ? { id: v.id, lat: Number(best.lat), lng: Number(best.lon) } : null;
}

/**
 * Looks up map locations for villages that have none, one per second (OpenStreetMap's
 * fair-use limit), and saves them every 20. Runs in this browser tab; keep it open.
 */
export function FindLocations({ missing }: { missing: Missing[] }) {
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [found, setFound] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const stop = useRef(false);

  async function run() {
    setRunning(true);
    setNote(null);
    stop.current = false;
    let batch: Found[] = [];
    let hits = 0;
    const flush = async () => {
      if (!batch.length) return;
      const res = await saveLookedUpLocations(batch);
      if (res?.error) throw new Error(res.error);
      batch = [];
    };
    try {
      for (let i = 0; i < missing.length && !stop.current; i++) {
        const started = Date.now();
        const hit = await lookUp(missing[i]);
        if (hit) {
          batch.push(hit);
          hits++;
          setFound(hits);
        }
        setDone(i + 1);
        if (batch.length >= 20) await flush();
        await sleep(Math.max(0, 1100 - (Date.now() - started)));
      }
      await flush();
      setNote(`${hits} of ${missing.length} villages found and saved. Reload the page to see them.`);
    } catch (e) {
      await flush().catch(() => {});
      setNote(`Stopped: ${e instanceof Error ? e.message : String(e)}. Saved what was found so far; press again to continue.`);
    } finally {
      setRunning(false);
    }
  }

  if (!missing.length) return null;
  const minutes = Math.ceil(missing.length / 55);
  return (
    <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
      <p className="font-medium text-blue-950">Find Map Locations</p>
      <p className="mt-1 text-slate-600">
        Looks up the {missing.length} villages shown without a location on OpenStreetMap (free) and saves the ones it finds. About{" "}
        {minutes} minute{minutes === 1 ? "" : "s"}; keep this tab open. Pick one taluka above to do a smaller batch.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {running ? (
          <button onClick={() => (stop.current = true)} className="rounded-md border border-blue-200 bg-white px-4 py-2 font-medium text-blue-800">
            Stop
          </button>
        ) : (
          <button onClick={run} className="rounded-md bg-blue-700 px-4 py-2 font-medium text-white hover:bg-blue-800">
            Find locations
          </button>
        )}
        {(running || done > 0) && (
          <span className="text-slate-700">
            {done} / {missing.length} checked · {found} found
          </span>
        )}
      </div>
      {note && <p className="mt-2 text-slate-700">{note}</p>}
      <p className="mt-2 text-xs text-slate-500">Locations © OpenStreetMap contributors. Check a few on the map; fix any wrong one by pasting a Google Maps link.</p>
    </div>
  );
}
