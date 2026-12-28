// The road for a bus through its stops, from the routing service Geoapify: https://apidocs.geoapify.com/docs/routing/
// The service plans for buses (mode=bus). It knows no traffic of today, no closed roads and no low bridges beyond OpenStreetMap.

export type Place = { lat: number; lng: number };
export type RoadKind = "best" | "short" | "easy";
/** One turn: `at` is its point in `line`. */
export type Turn = { at: number; way: string; text: string; street: string };
/** `legs` holds, for every stop on the way, its point in `line`. */
export type Road = { kind: RoadKind; metres: number; seconds: number; line: [number, number][]; legs: number[]; turns: Turn[] };

const TYPES: [RoadKind, string][] = [["best", "balanced"], ["short", "short"], ["easy", "less_maneuvers"]];
// deno-lint-ignore no-explicit-any
type Any = any;
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** The answer of the service as one line with its turns, or null when it is not a usable road. */
export function roadOf(kind: RoadKind, answer: Any): Road | null {
  const f = answer?.features?.[0], p = f?.properties, parts = f?.geometry?.type === "LineString" ? [f.geometry.coordinates] : f?.geometry?.coordinates;
  if (!Array.isArray(parts) || !Array.isArray(p?.legs) || p.legs.length !== parts.length || !number(p.distance) || !number(p.time)) return null;
  const line: [number, number][] = [], legs: number[] = [], turns: Turn[] = [];
  for (const [i, part] of (parts as Any[]).entries()) {
    if (!Array.isArray(part) || part.length === 0 || !part.every((c) => number(c?.[0]) && number(c?.[1]))) return null;
    const start = line.length;
    for (const [lng, lat] of part) line.push([Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
    legs.push(line.length - 1);
    for (const s of p.legs[i].steps ?? []) {
      const way = String(s.instruction?.type ?? ""), said = String(s.instruction?.text ?? "").slice(0, 200);
      // the start and the stops are shown by the app itself
      if (!said || !number(s.from_index) || s.from_index >= part.length || /^(StartAt|DestinationReached|None$)/.test(way)) continue;
      const street = Array.isArray(s.instruction?.streets) ? s.instruction.streets[0] : s.instruction?.streets;
      turns.push({ at: start + s.from_index, way: way.slice(0, 40), text: said, street: typeof street === "string" ? street.slice(0, 80) : "" });
    }
  }
  return line.length > 1 ? { kind, metres: Math.round(p.distance), seconds: Math.round(p.time), line, legs, turns } : null;
}

/** Two roads are the same for a driver when nearly every point of one lies on the other. */
export function sameRoad(a: Road, b: Road) {
  if (Math.abs(a.metres - b.metres) > Math.max(60, a.metres * .02)) return false;
  const near = (p: [number, number], l: [number, number][]) => { const k = Math.cos(p[0] * Math.PI / 180); return l.some((q, i) => { if (!i) return false; const o = l[i - 1], ax = (o[1] - p[1]) * k, ay = o[0] - p[0], dx = (q[1] - o[1]) * k, dy = q[0] - o[0], n = dx * dx + dy * dy, t = n ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / n)) : 0; return Math.hypot(ax + t * dx, ay + t * dy) * 111195 < 25; }); };
  const some = a.line.filter((_, i) => i % Math.max(1, Math.floor(a.line.length / 60)) === 0);
  return some.filter((p) => near(p, b.line)).length >= some.length * .95;
}

/** The best road and, when `all` is asked, the other ones that really differ. An alternative that fails is left out. */
export async function roads(key: string, places: Place[], all: boolean, base = "https://api.geoapify.com"): Promise<Road[]> {
  const ask = async ([kind, type]: [RoadKind, string]) => {
    const q = new URLSearchParams({ waypoints: places.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join("|"), mode: "bus", type, details: "instruction_details", lang: "en", apiKey: key });
    const r = await fetch(`${base}/v1/routing?${q}`, { signal: AbortSignal.timeout(12_000) });
    if (!r.ok) { await r.body?.cancel(); throw new Error("routing service: " + r.status); }
    return roadOf(kind, await r.json());
  };
  const got = await Promise.allSettled((all ? TYPES : TYPES.slice(0, 1)).map(ask)), list: Road[] = [];
  for (const g of got) if (g.status === "fulfilled" && g.value && !list.some((x) => sameRoad(g.value!, x))) list.push(g.value);
  if (!list.length) throw (got.find((g) => g.status === "rejected") as PromiseRejectedResult | undefined)?.reason ?? new Error("routing service: no road");
  return list;
}

/** What still has to be driven: the open stops of the running trip, or the whole route of the next one. Stops without a place are left out. */
// deno-lint-ignore no-explicit-any
export function ahead(state: any, direction: string): Place[] {
  const ok = (s: Any) => number(s?.lat) && number(s?.lng);
  if (state.trip) {
    const stops: Any[] = state.trip.stops ?? [], last = stops.reduce((k: number, s, i) => s.arrived_at || s.passed ? i : k, -1);
    return stops.slice(last + 1).filter(ok).map((s) => ({ lat: s.lat, lng: s.lng }));
  }
  const stops = (state.route?.stops ?? []).filter(ok).map((s: Any) => ({ lat: s.lat, lng: s.lng })), school = ok(state.place) ? [{ lat: state.place.lat, lng: state.place.lng }] : [];
  return direction === "evening" ? [...school, ...stops.reverse()] : [...stops, ...school];
}
