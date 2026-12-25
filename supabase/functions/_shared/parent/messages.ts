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
