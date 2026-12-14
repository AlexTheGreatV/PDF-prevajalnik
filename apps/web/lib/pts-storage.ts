import { criteria, type Rating } from "./pts-report";

async function digest(input: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function ratingKey(pdf: string, created: string, language: string) {
  if (!pdf || !created) throw new Error("Missing document identity");
  return "pts:1.2:" + await digest(JSON.stringify([pdf, created, language]));
}

type Row = { segment: { segment_id: string }; revision: string; values: string[] };
const fingerprint = (key: string, row: Row) => digest(JSON.stringify([key, row.segment.segment_id, row.revision]));

export async function saveRatings(storage: Pick<Storage, "getItem" | "setItem">, key: string, rows: Row[]) {
  const entries = await Promise.all(rows.filter(r => r.values.length).map(async r =>
    [await fingerprint(key, r), r.values] as const));
  storage.setItem(key, JSON.stringify(Object.fromEntries(entries)));
  return entries.length;
}

export async function readRatings(storage: Pick<Storage, "getItem" | "setItem">, key: string, rows: Row[]) {
  const saved = JSON.parse(storage.getItem(key) ?? "{}");
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) throw new Error("Invalid ratings");
  const ratings = new Map<string, Rating>();
  await Promise.all(rows.map(async row => {
    const values: unknown = saved[await fingerprint(key, row)];
    if (Array.isArray(values) && values.length === criteria.length &&
      values.every(v => typeof v === "string" && (v === "" || (v.trim() && Number.isFinite(+v) && +v >= 0 && +v <= 100)))) {
      ratings.set(row.segment.segment_id, { revision: row.revision, values });
    }
  }));
  return ratings;
}
