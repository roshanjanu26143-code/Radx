import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { json, serviceClient } from "../_shared/sms/http.ts";
import { vapidKeys } from "../_shared/safety/push.ts";

// Sends queued browser notifications and emails, and removes evidence files whose time is over.
// Called by the database when an alert is created and every minute by pg_cron, with a Vault-held secret.
// "sent" means the push or email service accepted the message. It is never reported as delivered from here.

const APP_URL = Deno.env.get("RADX_APP_URL") ?? "https://radx-os.vercel.app";
const LEVEL: Record<string, string> = { critical: "Critical", high: "High priority", informational: "Information" };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const db = serviceClient();
  const { data: allowed } = await db.rpc("safety_worker_secret_ok", { p_secret: req.headers.get("x-safety-worker-secret") ?? "" });
  if (allowed !== true) return json({ error: "Forbidden" }, 403);

  const stats = { sent: 0, retry: 0, failed: 0, not_sent: 0, evidence_deleted: 0 };
  const finish = async (id: string, outcome: "sent" | "retry" | "failed" | "not_sent", reason: string | null = null, ref: string | null = null, dead: string[] = []) => {
    stats[outcome]++;
    const { error } = await db.rpc("safety_worker_finish", { p_id: id, p_outcome: outcome, p_reason: reason, p_ref: ref, p_dead: dead });
    if (error) console.error("finish", error.message);
  };
  const resend = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("RADX_EMAIL_FROM");
  let vapid: { publicKey: string; privateKey: string } | null = null;
  const started = Date.now();

  const send = async (job: any) => {
    const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(job.detected_at));
    const url = `/?safety=${job.incident_id}`;
    const line = [job.place, job.camera_code, time].filter(Boolean).join(" · ");
    if (job.closed) return finish(job.id, "not_sent", "The alert was already closed");
    if (job.channel === "email") {
      if (!resend || !from) return finish(job.id, "not_sent", "Email sending is not set up by RADX");
      try {
        const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(10_000),
          headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json", "Idempotency-Key": job.id },
          body: JSON.stringify({ from, to: [job.email], subject: `${LEVEL[job.priority]}: ${job.title}`,
            html: `<p><b>${esc(job.title)}</b><br>${esc(line)}</p><p>An automatic camera alert. A staff member must check it.</p><p><a href="${APP_URL}${url}">Open Acadamix</a></p>` }) });
        const out = await r.json().catch(() => ({}));
        if (r.ok && out.id) return finish(job.id, "sent", null, `resend:${out.id}`);
        return finish(job.id, r.status === 429 || r.status >= 500 ? "retry" : "failed", `Email service answered ${r.status}`);
      } catch { return finish(job.id, "retry", "Email service did not answer"); }
    }
    const subs = job.subscriptions ?? [];
    if (!subs.length) return finish(job.id, "not_sent", "This person has not turned on browser notifications");
    vapid ??= await vapidKeys(db);
    webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") ?? "mailto:notifications@radx-os.vercel.app", vapid.publicKey, vapid.privateKey);
    // teachers have no Acadamix login: their notification opens the Teacher Portal
    const payload = JSON.stringify({ title: `${LEVEL[job.priority]}: ${job.title}`, body: `${line}. Awaiting staff check.`, tag: `safety-${job.incident_id}`, url: job.audience === "teacher" ? "/teacher-attendance" : url });
    const dead: string[] = []; let ok = 0, temporary = false;
    await Promise.all(subs.map(async (s: any) => {
      try { await webpush.sendNotification(s.subscription, payload, { TTL: 3600, urgency: "high", timeout: 10_000 }); ok++; }
      catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.id); else if (!e?.statusCode || e.statusCode === 429 || e.statusCode >= 500) temporary = true; }
    }));
    if (ok) return finish(job.id, "sent", null, null, dead);
    return finish(job.id, temporary ? "retry" : "failed", temporary ? "Notification service did not answer" : "The browser no longer accepts notifications", null, dead);
  };

  while (Date.now() - started < 18_000) {
    const { data: jobs, error } = await db.rpc("safety_worker_claim", { p_limit: 50 });
    if (error) { console.error("claim", error.message); break; }
    if (!jobs?.length) break;
    await Promise.all(jobs.map((j: any) => send(j).catch((e) => finish(j.id, "retry", String(e?.message ?? "error").slice(0, 100)))));
  }

  const { data: old } = await db.rpc("safety_worker_expired_evidence", { p_limit: 200 });
  if (old?.length) {
    const { error } = await db.storage.from("safety-evidence").remove(old.map((e: any) => e.path));
    if (error) console.error("evidence removal", error.message);
    else { await db.rpc("safety_worker_evidence_deleted", { p_ids: old.map((e: any) => e.id) }); stats.evidence_deleted = old.length; }
  }
  return json(stats);
});
