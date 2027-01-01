import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

async function removeSchoolObjects(admin: ReturnType<typeof createClient>, schoolId: string) {
  const { data: buckets, error: bucketError } = await admin.storage.listBuckets();
  if (bucketError) throw new Error(`Could not list storage buckets: ${bucketError.message}`);

  let removed = 0;
  for (const bucket of buckets ?? []) {
    const pending = [schoolId];
    const visited = new Set<string>();
    while (pending.length) {
      const prefix = pending.pop()!;
      if (visited.has(prefix)) continue;
      visited.add(prefix);
      if (visited.size > 10000) throw new Error(`Storage folder limit exceeded in bucket ${bucket.name}`);

      let offset = 0;
      while (true) {
        const { data: entries, error } = await admin.storage.from(bucket.name).list(prefix, {
          limit: 500, offset, sortBy: { column: "name", order: "asc" },
        });
        if (error) throw new Error(`Storage listing failed for ${bucket.name}/${prefix}: ${error.message}`);
        const page = entries ?? [];
        const files: string[] = [];
        for (const entry of page) {
          if (!entry.name || entry.name === ".") continue;
          const fullPath = `${prefix}/${entry.name}`;
          // Storage folders have no object id; only traverse paths rooted at this exact school ID.
          if (entry.id === null) pending.push(fullPath);
          else files.push(fullPath);
        }
        if (files.length) {
          const { error: removeError } = await admin.storage.from(bucket.name).remove(files);
          if (removeError) throw new Error(`Storage deletion failed in ${bucket.name}: ${removeError.message}`);
          removed += files.length;
        }
        if (page.length < 500) break;
        offset += page.length;
      }
    }
  }
  return removed;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Worker service configuration is missing" }, 500);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const secret = req.headers.get("x-radx-lifecycle-secret") ?? "";
  const { data: valid, error: verifyError } = await admin.rpc("cc_verify_lifecycle_cron", { p_secret: secret });
  if (verifyError || valid !== true) return json({ error: "Invalid worker secret" }, 401);

  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - 15 * 60_000).toISOString();
  // Recover claims left behind by a crashed worker; all phases are idempotent.
  await admin.from("school_lifecycle_requests").update({
    status: "failed", last_error: "Worker lease expired; safe retry scheduled", next_attempt_at: now,
  }).eq("status", "processing").lt("processing_started_at", staleBefore);

  const { data: due, error: dueError } = await admin.from("school_lifecycle_requests")
    .select("id,school_id,request_type,execute_at,notice_email_id,school_snapshot,attempts,status,storage_deleted_at,db_deleted_at,auth_deleted_user_ids")
    .in("request_type", ["company_delete", "school_delete", "school_reset"])
    .in("status", ["scheduled", "failed"])
    .lte("execute_at", now)
    .lte("next_attempt_at", now)
    .order("execute_at", { ascending: true })
    .limit(5);
  if (dueError) return json({ error: "Could not load due deletion requests" }, 500);

  const results: Array<Record<string, unknown>> = [];
  for (const request of due ?? []) {
    // The notice must have actually been sent, not merely queued.
    if (request.notice_email_id) {
      const { data: notice, error: noticeError } = await admin.from("platform_email_logs")
        .select("status").eq("id", request.notice_email_id).maybeSingle();
      if (noticeError || !notice || !["sent", "delivered"].includes(notice.status)) {
        results.push({ request_id: request.id, skipped: "export notice has not been sent" });
        continue;
      }
    } else if (request.request_type === "company_delete") {
      results.push({ request_id: request.id, skipped: "company deletion requires an export notice" });
      continue;
    }

    // Compare-and-set prevents two cron invocations processing the same request.
    const { data: claimed, error: claimError } = await admin.from("school_lifecycle_requests")
      .update({ status: "processing", processing_started_at: now, attempts: (request.attempts ?? 0) + 1, last_error: null })
      .eq("id", request.id).in("status", ["scheduled", "failed"]).select("id").maybeSingle();
    if (claimError || !claimed) continue;

    try {
      let removedObjects = 0;
      // A reset preserves uploaded files and the tenant logo. Permanent deletion removes all files.
      if (request.request_type !== "school_reset" && !request.storage_deleted_at) {
        removedObjects = await removeSchoolObjects(admin, request.school_id);
        const { error } = await admin.from("school_lifecycle_requests")
          .update({ storage_deleted_at: new Date().toISOString() }).eq("id", request.id);
        if (error) throw new Error(`Could not record storage cleanup: ${error.message}`);
      }

      const rpcName = request.request_type === "school_reset"
        ? "cc_execute_school_reset"
        : "cc_execute_school_deletion";
      const { data: deletion, error: deletionError } = await admin.rpc(rpcName, {
        p_request_id: request.id,
      });
      if (deletionError) throw new Error(`Database deletion failed: ${deletionError.message}`);

      const candidates = Array.isArray(deletion?.candidate_user_ids) ? deletion.candidate_user_ids : [];
      const deletedUsers: string[] = [...(request.auth_deleted_user_ids ?? [])];
      for (const userId of candidates) {
        if (deletedUsers.includes(userId)) continue;
        const { data: existing, error: lookupError } = await admin.auth.admin.getUserById(userId);
        if (lookupError && !/not found|user_not_found/i.test(lookupError.message)) {
          throw new Error(`Could not verify school login account ${userId}: ${lookupError.message}`);
        }
        if (!existing?.user) { deletedUsers.push(userId); continue; }
        const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
        if (deleteError && !/not found|user_not_found/i.test(deleteError.message)) {
          throw new Error(`Could not delete school login account ${userId}: ${deleteError.message}`);
        }
        deletedUsers.push(userId);
      }

      const { error: finishError } = await admin.from("school_lifecycle_requests").update({
        status: "completed", completed_at: new Date().toISOString(), db_deleted_at: new Date().toISOString(),
        auth_deleted_user_ids: deletedUsers, last_error: null,
      }).eq("id", request.id).eq("status", "processing");
      if (finishError) throw new Error(`Deletion completed but queue status could not be saved: ${finishError.message}`);
      results.push({ request_id: request.id, status: "completed", storage_objects_removed: removedObjects, auth_users_removed: deletedUsers.length });
    } catch (error) {
      const message = (error instanceof Error ? error.message : "Unknown lifecycle worker error").slice(0, 1000);
      const attempt = (request.attempts ?? 0) + 1;
      const retryMinutes = Math.min(360, 2 ** Math.min(attempt, 8));
      await admin.from("school_lifecycle_requests").update({
        status: "failed", last_error: message,
        next_attempt_at: new Date(Date.now() + retryMinutes * 60_000).toISOString(),
      }).eq("id", request.id).eq("status", "processing");
      results.push({ request_id: request.id, status: "failed", error: message, retry_minutes: retryMinutes });
    }
  }

  return json({ ok: true, processed: results.length, results });
});
