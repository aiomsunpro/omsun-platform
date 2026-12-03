// Reading village lists pasted from Excel or uploaded as CSV, and map locations.

export type VillageRow = { name: string; taluka: string; district: string; pincode: string; lat: string; lng: string };

const HEADERS: Record<string, keyof VillageRow> = {
  name: "name", village: "name", "village name": "name", gaon: "name", "गाव": "name", "गावाचे नाव": "name",
  taluka: "taluka", tehsil: "taluka", "तालुका": "taluka",
  district: "district", jilha: "district", "जिल्हा": "district",
  pincode: "pincode", pin: "pincode", "pin code": "pincode",
  lat: "lat", latitude: "lat",
  lng: "lng", lon: "lng", long: "lng", longitude: "lng",
};

function splitLine(line: string, sep: string) {
  if (sep === "\t") return line.split("\t");
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * The first line names the columns (Village, Taluka, District, PIN, Latitude,
 * Longitude in any order). A list with no header is read as one village name
 * per line, with the taluka and district from the form.
 */
export function parseVillageSheet(text: string, defaults: { taluka: string; district: string }) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], problem: "The list is empty." };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const head = splitLine(lines[0], sep).map((h) => HEADERS[h.trim().toLowerCase()]);
  const hasHeader = head.includes("name");
  const cols: (keyof VillageRow | undefined)[] = hasHeader ? head : ["name"];
  const rows: VillageRow[] = [];
  for (const line of hasHeader ? lines.slice(1) : lines) {
    const cells = hasHeader ? splitLine(line, sep) : [line];
    const r: VillageRow = { name: "", taluka: defaults.taluka, district: defaults.district, pincode: "", lat: "", lng: "" };
    cols.forEach((c, i) => {
      const v = (cells[i] ?? "").trim();
      if (c && v) r[c] = v;
    });
    if (!r.name) continue;
    const lat = Number(r.lat);
    const lng = Number(r.lng);
    if (r.lat || r.lng) {
      if (!r.lat || !r.lng || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return { rows: [], problem: `The location for ${r.name} looks wrong. Latitude and longitude must both be numbers.` };
      }
    }
    rows.push(r);
  }
  if (!rows.length) return { rows, problem: "No village names found. The first line should name the columns, like: Village, Taluka, District." };
  if (rows.length > 5000) return { rows: [], problem: "Upload at most 5,000 villages at a time." };
  return { rows, problem: null };
}

/** "17.8061, 76.6105" or a Google Maps link -> { lat, lng }. */
export function parseLocation(raw: string): { lat: number; lng: number } | null {
  const m =
    raw.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ??
    raw.match(/[?&](?:q|query|destination|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) ??
    raw.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ??
    raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

type Place = { name: string; taluka: string | null; district?: string | null; lat: number | null; lng: number | null };
const placeQuery = (v: Place) =>
  v.lat != null && v.lng != null ? `${v.lat},${v.lng}` : encodeURIComponent([v.name, v.taluka, v.district, "Maharashtra"].filter(Boolean).join(", "));

/**
 * Google Maps directions through the villages in order. A Google Maps link takes at most
 * 9 stops on the way, so a long route becomes several links, each starting where the last ended.
 */
export function routeLinks(villages: Place[]) {
  const links: string[] = [];
  for (let start = 0; start < villages.length; start += 10) {
    const origin = start === 0 ? null : villages[start - 1];
    const part = villages.slice(start, start + 10);
    const destination = part[part.length - 1];
    const stops = part.slice(0, -1);
    links.push(
      "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
        (origin ? `&origin=${placeQuery(origin)}` : "") +
        `&destination=${placeQuery(destination)}` +
        (stops.length ? `&waypoints=${stops.map(placeQuery).join("%7C")}` : ""),
    );
  }
  return links;
}

export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
