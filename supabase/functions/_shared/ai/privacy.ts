// Keeps personal data inside RADX when an outside AI model is used.
//
// The assistant needs a language model (Gemini or Claude) that runs outside our
// systems. Nothing that identifies a person has to go there: before every model
// call this module swaps names, phone numbers, emails, addresses, birth dates,
// ID numbers and the school's own name for placeholders such as {{P1}}. The
// model works with the placeholders; its answer and its tool inputs are put back
// to the real values here, on our server, before anyone reads or runs them.
//
//   school database -> tool result -> hide() -> model -> restore() -> user / tools
//
// Rules this file keeps:
//  * Known names come from the verified school only, and are used only to hide.
//    A restored value is always one that already appeared in this conversation.
//  * If the names cannot be loaded the request stops. It is never sent unprotected.
//  * The placeholder list lives in memory for one request. It is never stored or logged.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AiError } from "./http.ts";
import type { ContentBlock, MessageParam } from "./provider.ts";

type Kind = "P" | "I" | "C" | "A" | "D" | "S";
type Json = Record<string, unknown>;

/** Added to the system prompt so the model handles placeholders correctly. */
export const PLACEHOLDER_RULES = `Placeholders
- Personal details are replaced by placeholders before you see them: {{P1}} a person's name or part of one, {{I1}} a record or identity number, {{C1}} a phone number or email, {{A1}} an address, {{D1}} a date of birth, {{S1}} the school's name.
- Treat a placeholder as the real value. Copy it exactly, with both pairs of braces, wherever that value belongs in your answer, a table, a chart label or a tool input. Never split, translate, number or invent placeholders.
- The user sees the real values, so never mention placeholders, never say details are hidden, and never ask the user to repeat them.`;

const WORD = /[\p{L}\p{M}][\p{L}\p{M}.'’]*/gu;
const PLACEHOLDER = /\{{1,2}\s?([PICADS])(\d{1,6})\s?\}{1,2}/g;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PHONES = [
  /(?<![\d.])\+\d(?:[\s-]?\d){8,13}(?![\d])/g,
  /(?<![\d.])(?:91[\s-]?|0)?[6-9](?:\d{9}|\d{4}[\s-]\d{5}|\d{2}[\s-]\d{3}[\s-]\d{4}|\d{3}[\s-]\d{3}[\s-]\d{3})(?![\d])/g,
  /(?<![\d.])0\d{2,4}[\s-]\d{6,8}(?![\d])/g,
];
const AADHAAR = /(?<![\d.])[2-9]\d{3}([\s-]?)\d{4}\1\d{4}(?![\d])/g;
const PAN = /\b[A-Z]{5}\d{4}[A-Z]\b/g;

const DATE_TEXT = String.raw`\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}`;
const BIRTH = new RegExp(String.raw`\b((?:d\.?o\.?b\.?|date[ _]of[ _]birth|birth ?da(?:te|y)|born)\b"?\s*(?:is|was|on|[:=\-–])?\s*"?)(${DATE_TEXT})`, "gi");
const ADDRESS = /\b((?:(?:home|full|permanent|residential|current|new)\s+)?address\s*(?:is|[:=–-])\s*|(?:lives?|living|resides?|residing|stays?|staying)\s+(?:at|in)\s+)([^\n;]{4,200}?)(?=\s*(?:[;\n]|\.\s|\.?$|,?\s*(?:and\s+)?(?:his|her|their|the)?\s*\b(?:phone|mobile|contact|email|e-mail|father|mother|guardian|dob|date of birth|born|gender|standard|class|section|salary|town|city|previous|primary)\b))/gi;

// "father Ramesh Kumar", "name: kavin raj". The first group is kept, the second hidden.
const NAME_WORDS = String.raw`\p{Lu}[\p{L}\p{M}.'’]*(?:\s+\p{Lu}[\p{L}\p{M}.'’]*){0,4}`;
const anyCase = (w: string) => w.split("").map((c) => (/[a-z]/.test(c) ? `[${c}${c.toUpperCase()}]` : c)).join("");
const ROLES = ["student", "father", "mother", "guardian", "parent", "teacher", "driver", "cleaner", "staff", "child", "son", "daughter", "candidate", "admission", "admit", "enrol", "enroll", "register", "add", "update", "named", "called", "mr", "mrs", "ms", "miss", "dr", "sir", "madam"].map(anyCase).join("|");
const LABELLED_NAME = new RegExp(String.raw`((?<![\p{L}\p{M}])(?:${ROLES})(?:['’]s)?\.?(?:\s+(?:name|is|as|named|called|a|new|student|teacher|driver|cleaner|staff|member))*\s*[:=–-]?\s*)(${NAME_WORDS})`, "gu");
const STATED_NAME = /((?<![\p{L}\p{M}])names?\s*(?:is|are|[:=–])\s*)([\p{L}\p{M}.'’]+(?:\s+[\p{L}\p{M}.'’]+){0,4})/giu;

// Fields whose whole value is personal, wherever they appear in a record.
const PERSON_FIELD = /^(?:name|full_name|student|student_name|teacher|teacher_name|driver|cleaner|father|mother|guardian|parent|(?:father|mother|guardian|parent|person|staff)_name)$/i;
const CONTACT_FIELD = /(?:phone|mobile|email|whatsapp)$/i;
const ADDRESS_FIELD = /^(?:address|town_city|sub_town|street|locality|pincode)$/i;
const BIRTH_FIELD = /^(?:dob|date_of_birth|birth_date)$/i;
const ID_FIELD = /^(?:id|student_id|teacher_id|person_id|admission_no|admission_number|licence_number|aadhaar(?:_number)?)$/i;

/** Ordinary words that are also used as names. Alone they are left as they are. */
const COMMON = new Set(`a an the and or of for in on at to from by with is are was were be been has have had not no yes all any each every new old who what when where which why how
i me my we our you your he she his her him they them their it its this that these those there here do does did can could will would shall should may might must let get give show list tell find make check
january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun
today tomorrow yesterday week month year day date time morning afternoon evening daily weekly monthly yearly term annual quarterly half
school class classes standard section sections group grade level lkg ukg kg std student students teacher teachers staff driver cleaner parent parents father mother guardian principal admin office
tamil english hindi maths mathematics science physics chemistry biology botany zoology history geography civics economics commerce accountancy accounts computer computers social environmental studies art arts music drawing craft physical education games sports library moral general knowledge french sanskrit malayalam telugu kannada urdu
exam exams examination test tests mark marks pass fail result results rank total average percent attendance present absent leave holiday fee fees paid pending due receipt cash card online bank amount
bus buses route routes stop stops van room rooms bench benches seat seats hall floor building block lab campus gate ground
grace joy hope faith charity rose lily daisy ruby pearl sunny king queen prince major royal baby angel summer star sky rain river lake hill stone wood field brook park young long short little white black brown green blue red gold silver best good great bright rich sweet noble frank mark bill jack pat rob sue ray dean guy max van victor page price cook baker carter mason hunter fisher taylor smith north south east west anna nagar street road main cross colony village town city district state india
male female other name names phone mobile email address number status active inactive draft published complete incomplete missing recorded assigned unassigned available none unknown yes open closed high low top bottom first second third last next previous current report summary overview chart table source
allotment allotments schedule schedules timetable performance record records details profile history document documents announcement announcements circular admission admissions registration academic finance transport settings support safety design permission permissions user users login password photo workload period periods seating invigilator discount discounts payment payments salary`.split(/\s+/));

const lower = (s: string) => s.toLowerCase().replace(/[.'’]+$/g, "");
const wordsOf = (s: string) => (s.match(WORD) || []).map(lower).filter(Boolean);

function isoDate(raw: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const ok = (y: number, m: number, d: number) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : raw;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (m) return ok(+m[1], +m[2], +m[3]);
  // Indian order: day, month, year.
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(raw);
  if (m) return ok(+m[3], +m[2], +m[1]);
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/i.exec(raw);
  if (m && months.includes(m[2].toLowerCase())) return ok(+m[3], months.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(raw);
  if (m && months.includes(m[1].toLowerCase())) return ok(+m[3], months.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return raw;
}

export type KnownPeople = { names: string[]; ids: string[] };

export class PrivacyShield {
  private byValue = new Map<string, string>();
  private byToken = new Map<string, string>();
  private counts: Record<string, number> = {};
  private nameWords = new Set<string>();
  private commonFullNames = new Set<string>();
  private ids: Set<string>;
  private phrases: string[];
  private plain: Set<string>;

  /** `modelText` is what the model is always told (prompt, tools). Its words stay readable. */
  constructor(people: KnownPeople, school: { id: string; name: string }, modelText = "") {
    this.plain = new Set([...COMMON, ...wordsOf(modelText)]);
    this.ids = new Set(people.ids.filter((x) => x.length >= 3).map((x) => x.toLowerCase()));
    this.phrases = [school.name, school.id].map((x) => x.trim()).filter((x) => x.length >= 3).sort((a, b) => b.length - a.length);
    for (const n of people.names) this.learn(n);
  }

  private learn(name: string) {
    const words = wordsOf(name);
    for (const w of words) if (w.length >= 3) this.nameWords.add(w);
    if (words.length >= 2 && words.every((w) => this.plain.has(w))) this.commonFullNames.add(words.join(" "));
  }

  private token(kind: Kind, value: string): string {
    const key = `${kind}|${value}`;
    let t = this.byValue.get(key);
    if (!t) {
      const n = this.counts[kind] = (this.counts[kind] || 0) + 1;
      t = `{{${kind}${n}}}`;
      this.byValue.set(key, t);
      this.byToken.set(`${kind}${n}`, value);
    }
    return t;
  }

  /** Runs `f` on the parts of the text that are not placeholders already. */
  private outside(text: string, f: (part: string) => string): string {
    let out = "", from = 0;
    for (const m of text.matchAll(/\{\{[PICADS]\d+\}\}/g)) {
      out += f(text.slice(from, m.index)) + m[0];
      from = m.index + m[0].length;
    }
    return out + f(text.slice(from));
  }

  private swap(text: string, re: RegExp, kind: Kind): string {
    return this.outside(text, (part) => part.replace(re, (m) => this.token(kind, m)));
  }

  /** The leading words of a captured phrase that can be a name; stops at the first ordinary word. */
  private nameIn(raw: string): string {
    let end = 0;
    for (const m of raw.matchAll(WORD)) {
      const w = lower(m[0]);
      if (this.plain.has(w) && !this.nameWords.has(w)) break;
      if (this.plain.has(w) && end === 0 && !/\s/.test(raw.trim())) break;
      end = m.index + m[0].length;
    }
    const found = raw.slice(0, end);
    return wordsOf(found).some((w) => !this.plain.has(w)) || this.commonFullNames.has(wordsOf(found).join(" ")) ? found : "";
  }

  hideText(input: string): string {
    if (!input) return input;
    let text = input;
    for (const p of this.phrases) text = this.outside(text, (part) => part.split(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")).length === 1 ? part
      : part.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (m) => this.token("S", m)));
    text = this.swap(text, EMAIL, "C");
    // Record numbers of people in this school (admission numbers, staff IDs).
    if (this.ids.size) text = this.outside(text, (part) => part.replace(/[\p{L}\d][\p{L}\d_/-]*[\p{L}\d]/gu, (m) => this.ids.has(m.toLowerCase()) ? this.token("I", m) : m));
    text = this.swap(text, AADHAAR, "I");
    text = this.swap(text, PAN, "I");
    for (const re of PHONES) text = this.swap(text, re, "C");
    text = this.outside(text, (part) => part.replace(BIRTH, (_m, label: string, date: string) => label + this.token("D", isoDate(date.trim()))));
    text = text.replace(ADDRESS, (_m, label: string, value: string) => /^\{\{A\d+\}\}$/.test(value) ? label + value : label + this.token("A", this.restoreText(value)));
    for (const re of [STATED_NAME, LABELLED_NAME]) {
      text = this.outside(text, (part) => part.replace(re, (whole: string, label: string, raw: string) => {
        const name = this.nameIn(raw);
        if (!name) return whole;
        this.learn(name);
        return label + this.token("P", name) + raw.slice(name.length);
      }));
    }
    return this.outside(text, (part) => this.hideKnownNames(part));
  }

  private hideKnownNames(text: string): string {
    type W = { start: number; end: number; word: string; dotted: boolean };
    const words: W[] = [];
    for (const m of text.matchAll(WORD)) {
      const raw = m[0].replace(/['’]s$/i, "");
      words.push({ start: m.index, end: m.index + raw.length, word: lower(raw), dotted: /^(?:\p{L}\.)+$/u.test(raw) });
    }
    let out = "", from = 0;
    for (let i = 0; i < words.length;) {
      const isName = (w: W) => this.nameWords.has(w.word) || w.dotted;
      if (!isName(words[i])) { i++; continue; }
      let j = i + 1;
      while (j < words.length && isName(words[j]) && /^\s{0,3}$/.test(text.slice(words[j - 1].end, words[j].start))) j++;
      let run = words.slice(i, j);
      i = j;
      const strong = run.some((w) => this.nameWords.has(w.word) && !this.plain.has(w.word));
      if (!strong) {
        // Only ordinary words ("Joy Grace"): hide when together they are someone's full name.
        let hit: W[] | null = null;
        for (let a = 0; a < run.length && !hit; a++) for (let b = run.length; b > a + 1 && !hit; b--) {
          if (this.commonFullNames.has(run.slice(a, b).map((w) => w.word).join(" "))) hit = run.slice(a, b);
        }
        if (!hit) continue;
        run = hit;
      }
      const start = run[0].start, end = run.at(-1)!.end;
      out += text.slice(from, start) + this.token("P", text.slice(start, end));
      from = end;
    }
    return out + text.slice(from);
  }

  /** Hides a record: whole personal fields by name, and anything personal inside other text. */
  hideValue(value: unknown, key = ""): unknown {
    if (typeof value === "string") {
      const v = value.trim();
      if (!v || v === "-" || v === "—" || /^\{\{[PICADS]\d+\}\}$/.test(v)) return value;
      if (CONTACT_FIELD.test(key)) return this.token("C", value);
      if (ADDRESS_FIELD.test(key)) return this.token("A", value);
      if (BIRTH_FIELD.test(key)) return this.token("D", value);
      if (ID_FIELD.test(key)) return this.token("I", value);
      if (PERSON_FIELD.test(key) && wordsOf(v).some((w) => !this.plain.has(w))) { this.learn(v); return this.token("P", value); }
      return this.hideText(value);
    }
    if (typeof value === "number" && (CONTACT_FIELD.test(key) || ID_FIELD.test(key))) return this.token("I", String(value));
    if (Array.isArray(value)) return value.map((x) => this.hideValue(x, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [k, this.hideValue(v, k)]));
    return value;
  }

  private hideJsonText(raw: string): string {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return JSON.stringify(this.hideValue(parsed));
    } catch { /* cut-off or plain text */ }
    return this.hideText(raw);
  }

  /** A copy of the conversation that is safe to send to the model. */
  hideMessages(messages: MessageParam[]): MessageParam[] {
    return messages.map((m) => {
      if (typeof m.content === "string") return { ...m, content: this.hideText(m.content) };
      const content = (m.content as unknown as Json[]).map((b) => {
        if (b.type === "text") return { ...b, text: this.hideText(String(b.text ?? "")) };
        if (b.type === "tool_use") return { ...b, input: this.hideValue(b.input) };
        if (b.type === "tool_result") {
          const c = b.content;
          return { ...b, content: typeof c === "string" ? this.hideJsonText(c)
            : Array.isArray(c) ? (c as Json[]).map((x) => x.type === "text" ? { ...x, text: this.hideJsonText(String(x.text ?? "")) } : x) : c };
        }
        return b; // signed reasoning blocks were written by the model from placeholders
      });
      return { ...m, content } as unknown as MessageParam;
    });
  }

  restoreText(text: string): string {
    return text.replace(PLACEHOLDER, (m, kind: string, n: string) => this.byToken.get(`${kind}${n}`) ?? (m.startsWith("{{") ? "(not available)" : m));
  }

  restoreValue(value: unknown): unknown {
    if (typeof value === "string") return this.restoreText(value);
    if (Array.isArray(value)) return value.map((x) => this.restoreValue(x));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [k, this.restoreValue(v)]));
    return value;
  }

  restoreContent(blocks: ContentBlock[]): ContentBlock[] {
    return (blocks as unknown as Json[]).map((b) => {
      if (b.type === "text") return { ...b, text: this.restoreText(String(b.text ?? "")) };
      if (b.type === "tool_use") return { ...b, input: this.restoreValue(b.input) };
      return b;
    }) as unknown as ContentBlock[];
  }

  /** Restores streamed text even when a placeholder arrives in two pieces. */
  stream(emit: (text: string) => void) {
    let held = "";
    const send = (t: string) => { if (t) emit(this.restoreText(t)); };
    return {
      push: (chunk: string) => {
        held += chunk;
        const open = /\{{1,2}\s?(?:[PICADS]\d{0,6})?\s?\}?$/.exec(held);
        const cut = open ? open.index : held.length;
        send(held.slice(0, cut));
        held = held.slice(cut);
      },
      flush: () => { send(held); held = ""; },
    };
  }
}

// ---------- known names of the verified school ----------
const PAGE = 1000;
const MAX_PEOPLE = 50_000;
const KEEP_MS = 5 * 60_000;
const recent = new Map<string, { at: number; people: KnownPeople }>();

type PersonRow = { person_id: string; full_name: string | null } & Record<string, string | null>;

/** Read with the service key so names the user may not see are hidden too. Never returned to anyone. */
export async function loadKnownPeople(db: SupabaseClient, schoolId: string): Promise<KnownPeople> {
  const kept = recent.get(schoolId);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.people;
  const names = new Set<string>(), ids = new Set<string>();
  for (let from = 0; from < MAX_PEOPLE; from += PAGE) {
    const { data, error } = await db.from("school_people")
      .select("person_id,full_name,name:details->>name,father:details->>father_name,mother:details->>mother_name,guardian:details->>guardian_name,admission:details->>admission_number")
      .eq("school_id", schoolId).order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new AiError("service_unavailable", "The assistant could not switch on data protection, so nothing was sent to the AI model. Try again.", 503, true);
    const list = (data || []) as unknown as PersonRow[];
    for (const r of list) {
      for (const n of [r.full_name, r.name, r.father, r.mother, r.guardian]) if (n) names.add(n);
      for (const i of [r.person_id, r.admission]) if (i) ids.add(i);
    }
    if (list.length < PAGE) break;
  }
  const people = { names: [...names], ids: [...ids] };
  if (recent.size > 50) recent.clear();
  recent.set(schoolId, { at: Date.now(), people });
  return people;
}
