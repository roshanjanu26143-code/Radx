// Permission-checked, tenant-filtered data access for AI tools.
//
// Every read uses the caller's own JWT (RLS = existing Acadamix permissions) AND an
// explicit school_id filter for the verified school. The LLM never writes SQL; it can
// only call the fixed tools in tools.ts, which call these helpers.
import { AiError } from "./http.ts";
import type { Caller } from "./context.ts";

export type Source = { kind: "data" | "document"; label: string; detail?: string; as_of: string };

export type DataContext = {
  caller: Caller;
  today: string; // YYYY-MM-DD, Asia/Kolkata
  now: string;
  sources: Source[];
  cache: Map<string, unknown>;
};

const PAGE = 1000;
const MAX_ROWS = 30000;

// deno-lint-ignore no-explicit-any
type Query = any;

export async function rows<T = Record<string, unknown>>(
  ctx: DataContext, table: string, columns: string, label: string,
  filter?: (q: Query) => Query, orderBy = "id",
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    let q = ctx.caller.userDb.from(table).select(columns).eq("school_id", ctx.caller.schoolId);
    if (filter) q = filter(q);
    const { data, error } = await q.order(orderBy, { ascending: true }).range(from, from + PAGE - 1);
    if (error) {
      console.error(`acadamix-ai read ${table} failed`, error.message);
      throw new AiError("data_retrieval_failed", `Could not read ${label} records. Try again.`, 502, true);
    }
    out.push(...(data as T[]));
    if (!data || data.length < PAGE) break;
  }
  addSource(ctx, label, table);
  return out;
}

export function addSource(ctx: DataContext, label: string, detail?: string) {
  if (!ctx.sources.some((s) => s.kind === "data" && s.label === label)) {
    ctx.sources.push({ kind: "data", label, detail, as_of: ctx.now });
  }
}

export async function cached<T>(ctx: DataContext, key: string, load: () => Promise<T>): Promise<T> {
  if (ctx.cache.has(key)) return ctx.cache.get(key) as T;
  const value = await load();
  ctx.cache.set(key, value);
  return value;
}

// ---------- shared loaders ----------
export type Student = {
  id: string; name: string; standard: string; section: string; group: string; gender: string;
  admission_no: string; admitted_on: string; transport_required: boolean | null; has_parent_contact: boolean;
  missing: string[]; academic_year: string; left: boolean;
};

type PersonRow = { person_id: string; full_name: string; created_at: string; details: Record<string, unknown> | null };
const s = (v: unknown) => (typeof v === "string" ? v.trim() : v === null || v === undefined ? "" : String(v));

export function studentFromRow(r: PersonRow): Student {
  const d = r.details || {};
  const standard = s(d.joining_standard) || s(d.standard);
  const section = s(d.section);
  const contact = [d.father_mobile, d.mother_mobile, d.guardian_mobile, d.father_phone, d.mother_phone, d.guardian_phone].some((v) => s(v).replace(/\D/g, "").length >= 10);
  const missing: string[] = [];
  if (!standard) missing.push("standard");
  if (!section) missing.push("section");
  if (!s(d.date_of_birth) && !s(d.dob)) missing.push("date of birth");
  if (!contact) missing.push("parent mobile");
  if (!s(d.gender)) missing.push("gender");
  if (!s(d.admission_number) && !r.person_id) missing.push("admission number");
  const tr = s(d.transport_required).toLowerCase();
  return {
    id: r.person_id, name: s(d.name) || r.full_name, standard, section, group: s(d.academic_group), gender: s(d.gender),
    admission_no: s(d.admission_number) || r.person_id, admitted_on: (r.created_at || "").slice(0, 10),
    transport_required: tr === "true" || tr === "yes" ? true : tr === "false" || tr === "no" ? false : null,
    has_parent_contact: contact, missing, academic_year: s(d.academic_year),
    left: ["inactive", "archived", "deleted", "transferred", "left", "withdrawn", "alumni", "graduated", "resigned"].includes(s(d.status).toLowerCase()),
  };
}

/** Students of the school today. Those who finished or left stay in the database and are only needed for their names. */
export async function loadStudents(ctx: DataContext): Promise<Student[]> {
  return (await everyStudent(ctx)).filter((x) => !x.left);
}
function everyStudent(ctx: DataContext): Promise<Student[]> {
  return cached(ctx, "students", async () => {
    const data = await rows<PersonRow>(ctx, "school_people", "person_id,full_name,created_at,details", "Student records (Admission)", (q) => q.eq("record_type", "Student"));
    return data.map(studentFromRow);
  });
}

export type Staff = { id: string; name: string; type: string; work: string; phone: string; teaching_range: string; head_of_standards: string[]; missing: string[] };

export function loadStaff(ctx: DataContext): Promise<Staff[]> {
  return cached(ctx, "staff", async () => {
    const data = await rows<PersonRow & { record_type: string }>(ctx, "school_people", "person_id,full_name,record_type,created_at,details", "Teacher and staff records (Peoples)",
      (q) => q.in("record_type", ["Teacher", "Staff", "Driver & Cleaner"]));
    return data.map((r) => {
      const d = r.details || {};
      const phone = s(d.phone);
      const missing: string[] = [];
      if (phone.replace(/\D/g, "").length < 10) missing.push("phone");
      if (r.record_type === "Teacher" && !s(d.teaching_range)) missing.push("teaching range");
      if (r.record_type === "Teacher" && !s(d.experience_subject)) missing.push("subject");
      if (r.record_type === "Driver & Cleaner" && s(d.work_role || d.role).toLowerCase().includes("driver") && !s(d.licence_number)) missing.push("licence number");
      return {
        id: r.person_id, name: s(d.name) || r.full_name, type: r.record_type,
        work: s(d.experience_subject) || s(d.role_of_work) || s(d.work_role) || s(d.role),
        phone, teaching_range: s(d.teaching_range),
        head_of_standards: Array.isArray(d.head_of_standards) ? (d.head_of_standards as unknown[]).map(s) : [],
        missing,
      };
    });
  });
}

export function personNames(ctx: DataContext): Promise<Map<string, string>> {
  return cached(ctx, "names", async () => {
    const [students, staff] = await Promise.all([everyStudent(ctx).catch(() => []), loadStaff(ctx).catch(() => [])]);
    return new Map<string, string>([...students.map((x) => [x.id, x.name] as [string, string]), ...staff.map((x) => [x.id, x.name] as [string, string])]);
  });
}

export type SchoolYear = { name: string | null; next: string | null; archived: string[] };
/** The active year, as set up under Academic Year. */
export function schoolYear(ctx: DataContext): Promise<SchoolYear> {
  return cached(ctx, "year", async () => {
    const { data } = await ctx.caller.userDb.rpc("academic_year_current", { p_school_id: ctx.caller.schoolId });
    return (data as SchoolYear | null) || { name: null, next: null, archived: [] };
  });
}

// ---------- dates & maths ----------
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}
export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400_000);
}
export function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}
export function money(n: number): number {
  return Math.round(n * 100) / 100;
}
export function sum<T>(items: T[], f: (x: T) => number): number {
  let t = 0;
  for (const i of items) t += f(i) || 0;
  return t;
}
export function groupBy<T>(items: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    const list = m.get(k);
    if (list) list.push(i); else m.set(k, [i]);
  }
  return m;
}
/** Natural sort for standards: LKG, UKG, Standard 1 … Standard 12. */
export function standardOrder(name: string): number {
  const n = name.toUpperCase();
  if (n.includes("PRE")) return -3;
  if (n.includes("LKG")) return -2;
  if (n.includes("UKG")) return -1;
  const m = /(\d+)/.exec(n);
  return m ? Number(m[1]) : 99;
}
export function sameStandard(a: string, b: string): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/^(standard|std\.?|class|grade)\s*/, "").trim();
  return norm(a) === norm(b);
}
export function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
