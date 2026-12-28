// Bus and result messages in the three languages of the parent portal. The database stores facts (bus, stop, time), and both the
// phone notification (edge function) and the list in the portal (web app) build their sentence here, so they always say the same.

export type Language = "en" | "ta" | "te";
export type Facts = { bus?: string; direction?: "morning" | "evening"; at?: string; stop?: string; eta?: string; minutes?: number; exam?: string; names?: string };
export type Said = { title: string; body: string };

export const clockIn = (t: string) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).toLowerCase().replace(/\s/g, " ");
/** "Bus 7" in the language of the parent. A registration number stays as it is. */
export const busIn = (l: Language, bus: string) => l === "en" ? bus : bus.replace(/^Bus (?=\S)/, l === "ta" ? "பஸ் " : "బస్ ");

/** null when the facts are not enough, or for messages the school wrote itself. */
export function say(l: Language, kind: string, f: Facts): Said | null {
  if (kind === "results" && f.exam) return {
    en: { title: `Results: ${f.exam}`, body: `${f.names || "Your child"}: the school has shared the results.` },
    ta: { title: `தேர்வு முடிவுகள்: ${f.exam}`, body: `${f.names || "உங்கள் பிள்ளை"}: பள்ளி முடிவுகளை வெளியிட்டுள்ளது.` },
    te: { title: `పరీక్ష ఫలితాలు: ${f.exam}`, body: `${f.names || "మీ పిల్లలు"}: స్కూల్ ఫలితాలను విడుదల చేసింది.` },
  }[l];
  if (!f.bus || !f.at) return null;
  const bus = busIn(l, f.bus), at = clockIn(f.at), morning = f.direction !== "evening", stop = f.stop, eta = f.eta && clockIn(f.eta);
  switch (kind) {
    case "trip_started": return {
      en: { title: `${bus} has started`, body: `The ${morning ? "morning" : "evening"} trip started at ${at}.` },
      ta: { title: `${bus} புறப்பட்டது`, body: `${morning ? "காலை" : "மாலை"} பயணம் ${at}-க்கு தொடங்கியது.` },
      te: { title: `${bus} బయలుదేరింది`, body: `${morning ? "ఉదయం" : "సాయంత్రం"} ట్రిప్ ${at}కి మొదలైంది.` },
    }[l];
    case "near": return !stop || !eta ? null : {
      en: { title: `${bus} is near ${stop}`, body: `Expected at about ${eta}.` },
      ta: { title: `${bus} ${stop} அருகில் வந்துவிட்டது`, body: `சுமார் ${eta}-க்கு வந்து சேரும்.` },
      te: { title: `${bus} ${stop} దగ్గరికి వచ్చింది`, body: `సుమారు ${eta}కి చేరుకుంటుంది.` },
    }[l];
    case "very_near": return !stop || !eta ? null : {
      en: { title: `${bus} is very near ${stop}`, body: `Expected at about ${eta}. Please be ready.` },
      ta: { title: `${bus} ${stop} மிக அருகில் வந்துவிட்டது`, body: `சுமார் ${eta}-க்கு வந்து சேரும். தயாராக இருங்கள்.` },
      te: { title: `${bus} ${stop} చాలా దగ్గరికి వచ్చింది`, body: `సుమారు ${eta}కి చేరుకుంటుంది. సిద్ధంగా ఉండండి.` },
    }[l];
    case "one_minute": return !stop || !eta ? null : {
      en: { title: `${bus} arrives in about 1 minute`, body: `At ${stop}, at about ${eta}.` },
      ta: { title: `${bus} சுமார் 1 நிமிடத்தில் வந்து சேரும்`, body: `${stop}, சுமார் ${eta}.` },
      te: { title: `${bus} సుమారు 1 నిమిషంలో చేరుకుంటుంది`, body: `${stop}, సుమారు ${eta}.` },
    }[l];
    // The reason is not known to the system, so none is given.
    case "held_up": return !stop || !eta ? null : {
      en: { title: `${bus} is held up on the way`, body: `Now expected at ${stop} at about ${eta}.` },
      ta: { title: `${bus} வழியில் தாமதமாகிறது`, body: `${stop}-க்கு இப்போது சுமார் ${eta}-க்கு வரும்.` },
      te: { title: `${bus} దారిలో ఆలస్యమవుతోంది`, body: `${stop}కి ఇప్పుడు సుమారు ${eta}కి చేరుకుంటుంది.` },
    }[l];
    case "departed": return !stop ? null : {
      en: { title: `${bus} has left ${stop}`, body: `Left at ${at}.` },
      ta: { title: `${bus} ${stop}-லிருந்து புறப்பட்டது`, body: `${at}-க்கு புறப்பட்டது.` },
      te: { title: `${bus} ${stop} నుండి బయలుదేరింది`, body: `${at}కి బయలుదేరింది.` },
    }[l];
    // Only the bus is tracked, so this never says that a child got on or off.
    case "stop_reached": return !stop ? null : {
      en: { title: `${bus} reached ${stop}`, body: `At the ${morning ? "pickup" : "drop-off"} stop since ${at}.` },
      ta: { title: `${bus} ${stop} வந்தடைந்தது`, body: `${morning ? "ஏறும்" : "இறங்கும்"} நிறுத்தத்தை ${at}-க்கு அடைந்தது.` },
      te: { title: `${bus} ${stop} చేరుకుంది`, body: `${morning ? "ఎక్కే" : "దిగే"} స్టాప్‌కు ${at}కి వచ్చింది.` },
    }[l];
    case "delayed": return !f.minutes ? null : {
      en: { title: `${bus} is running late`, body: `About ${f.minutes} minutes behind the timetable.` },
      ta: { title: `${bus} தாமதமாக வருகிறது`, body: `கால அட்டவணையை விட சுமார் ${f.minutes} நிமிடம் தாமதம்.` },
      te: { title: `${bus} ఆలస్యంగా వస్తోంది`, body: `టైమ్‌టేబుల్ కంటే సుమారు ${f.minutes} నిమిషాలు ఆలస్యం.` },
    }[l];
    case "trip_completed": return morning ? {
      en: { title: `${bus} reached school`, body: `Arrived at ${at}.` },
      ta: { title: `${bus} பள்ளியை அடைந்தது`, body: `${at}-க்கு வந்து சேர்ந்தது.` },
      te: { title: `${bus} స్కూల్‌కు చేరుకుంది`, body: `${at}కి వచ్చింది.` },
    }[l] : {
      en: { title: `${bus} has finished its trip`, body: `The evening trip ended at ${at}.` },
      ta: { title: `${bus} பயணத்தை முடித்தது`, body: `மாலை பயணம் ${at}-க்கு முடிந்தது.` },
      te: { title: `${bus} ట్రిప్ పూర్తయింది`, body: `సాయంత్రం ట్రిప్ ${at}కి ముగిసింది.` },
    }[l];
  }
  return null;
}
export const IMPORTANT: Record<Language, string> = { en: "Important", ta: "முக்கியம்", te: "ముఖ్యం" };

/** The announcements a school may word itself. The same list is checked in the database. */
export const SPOKEN = ["near", "very_near", "one_minute", "held_up", "stop_reached", "departed", "delayed"] as const;
export type Spoken = typeof SPOKEN[number];
export type Texts = Partial<Record<Spoken, string>>;
/** What the voice says. {bus} {stop} {minutes} {time} {child} are filled in with facts; a sentence that asks for a missing fact is not used. */
export const STANDARD: Record<Language, Record<Spoken, string>> = {
  en: {
    near: "{bus} will reach {stop} in about {minutes}.", very_near: "{bus} is very near {stop}, about {minutes} away. Please be ready.", one_minute: "{bus} will reach {stop} in about {minutes}.",
    held_up: "{bus} is held up on the way. It is now expected at {stop} at about {time}.", stop_reached: "{bus} has arrived at {stop}.", departed: "{bus} has left {stop}.", delayed: "{bus} is running about {minutes} late.",
  },
  ta: {
    near: "{bus}, {stop} வந்து சேர இன்னும் சுமார் {minutes}.", very_near: "{bus}, {stop} மிக அருகில் வந்துவிட்டது. இன்னும் சுமார் {minutes}. தயாராக இருங்கள்.", one_minute: "{bus}, {stop} வந்து சேர இன்னும் சுமார் {minutes}.",
    held_up: "{bus} வழியில் தாமதமாகிறது. {stop} நிறுத்தத்திற்கு இப்போது சுமார் {time} மணிக்கு வரும்.", stop_reached: "{bus}, {stop} வந்தடைந்தது.", departed: "{bus}, {stop} நிறுத்தத்திலிருந்து புறப்பட்டது.", delayed: "{bus} சுமார் {minutes} தாமதமாக வருகிறது.",
  },
  te: {
    near: "{bus}, {stop} చేరడానికి ఇంకా సుమారు {minutes}.", very_near: "{bus}, {stop} చాలా దగ్గరికి వచ్చింది. ఇంకా సుమారు {minutes}. సిద్ధంగా ఉండండి.", one_minute: "{bus}, {stop} చేరడానికి ఇంకా సుమారు {minutes}.",
    held_up: "{bus} దారిలో ఆలస్యమవుతోంది. {stop} స్టాప్‌కు ఇప్పుడు సుమారు {time} గంటలకు చేరుకుంటుంది.", stop_reached: "{bus}, {stop} చేరుకుంది.", departed: "{bus}, {stop} స్టాప్ నుండి బయలుదేరింది.", delayed: "{bus} సుమారు {minutes} ఆలస్యంగా వస్తోంది.",
  },
};
const minutesIn = (l: Language, n: number) => l === "en" ? `${n} minute${n === 1 ? "" : "s"}` : l === "ta" ? `${n} நிமிடம்` : `${n} ${n === 1 ? "నిమిషం" : "నిమిషాలు"}`;
const APPROACH = ["near", "very_near", "one_minute", "held_up"];

/**
 * One announcement as a sentence for the voice, true at the moment `now`: the minutes come from the arrival time, never from the name of the step.
 * `texts` is the school's own wording in this language. With `name` the child is named first, for parents with several children.
 * null: there is nothing true to say (any more).
 */
export function spoken(l: Language, kind: string, f: Facts, now: number, texts: Texts = {}, name = ""): string | null {
  if (!f.bus) return null;
  const left = f.eta ? (Date.parse(f.eta) - now) / 60_000 : null, k = kind as Spoken;
  if (APPROACH.includes(kind) && (left === null || left < -0.5)) return null;
  const n = kind === "delayed" ? f.minutes : left === null ? undefined : Math.max(1, Math.round(left)), moment = f.eta ?? f.at;
  const time = moment && (l === "en" ? clockIn(moment) : clockIn(moment).replace(/ ?[ap]m$/, ""));
  const fact: Record<string, string | undefined> = { bus: busIn(l, f.bus), stop: f.stop, minutes: n ? minutesIn(l, n) : undefined, time: time || undefined, child: f.names };
  const fill = (s?: string) => { if (!s) return null; let whole = true; const r = s.replace(/\{(\w+)\}/g, (_, x: string) => { if (!fact[x]) whole = false; return fact[x] ?? ""; }); return whole ? r : null; };
  const own = texts[k], said = fill(own) ?? fill(STANDARD[l][k]) ?? say(l, kind, f)?.title ?? null;
  return said && name && !(own && /\{child\}/.test(own)) ? `${name}. ${said}` : said;
}
