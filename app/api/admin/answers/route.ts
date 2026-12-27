import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin-auth";
import { emitDescriptiveResultNotification } from "@/lib/notifications";
import { supabaseAdmin } from "@/lib/supabase/admin";
const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  const auth = await requireAdminPermission("answers.review");
  if (!auth.authorized) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  const { data, error } = await supabaseAdmin.rpc("get_admin_descriptive_submissions", {
    p_actor_id: auth.userId,
    p_limit: 50,
  });

  if (error) {
    console.error("Descriptive review RPC failed.", {
      code: error.code,
      message: error.message,
    });
    const migrationPending = error.code === "PGRST202";
    return NextResponse.json(
      {
        error: migrationPending
          ? "Descriptive submission review requires the pending admin read RPC database migration."
          : "Unable to load descriptive submissions.",
      },
      { status: migrationPending ? 503 : 500, headers },
    );
  }

  const payload =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as { submissions?: unknown[]; limited?: boolean })
      : { submissions: [], limited: false };

  return NextResponse.json(
    {
      submissions: Array.isArray(payload.submissions) ? payload.submissions : [],
      limited: Boolean(payload.limited),
    },
    { headers },
  );
}
export async function PATCH(request: Request) {
  const auth = await requireAdminPermission("answers.review");
  if (!auth.authorized) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  let body: unknown; try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400, headers }); }
  if (!body || typeof body !== "object" || !("id" in body) || !("marks" in body) || !("notes" in body) || typeof body.id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.id) || typeof body.marks !== "number" || !Number.isFinite(body.marks) || body.marks < 0 || body.marks > 10000 || typeof body.notes !== "string" || body.notes.length > 10000) return NextResponse.json({ error: "Provide a valid submission, non-negative marks and notes." }, { status: 400, headers });
  const { data, error } = await supabaseAdmin.rpc("evaluate_descriptive_submission", {
    p_actor_id: auth.userId,
    p_submission_id: body.id,
    p_awarded_marks: body.marks,
    p_evaluator_notes: body.notes,
  });
  if (error || !data) {
    console.error("Atomic descriptive evaluation failed.", error);
    const message = error?.message?.includes("exceed paper maximum")
      ? "Marks cannot exceed the maximum configured for this paper."
      : error?.message?.includes("not configured")
        ? "This paper has no configured maximum marks; evaluation is blocked until its marking scheme is fixed."
        : error?.message?.includes("Only submitted")
          ? "Only submitted responses can be evaluated."
          : "Unable to save evaluation.";
    return NextResponse.json({ error: message }, { status: 400, headers });
  }

  try {
    const { data: reviewData } = await supabaseAdmin.rpc(
      "get_admin_descriptive_submissions",
      {
        p_actor_id: auth.userId,
        p_limit: 100,
      },
    );
    const submissions =
      reviewData &&
      typeof reviewData === "object" &&
      !Array.isArray(reviewData) &&
      Array.isArray((reviewData as { submissions?: unknown[] }).submissions)
        ? ((reviewData as { submissions: Array<Record<string, unknown>> }).submissions)
        : [];
    const matched = submissions.find((item) => item.id === body.id);
    if (matched && typeof matched.user_id === "string") {
      const blueprint =
        matched.blueprint && typeof matched.blueprint === "object" && !Array.isArray(matched.blueprint)
          ? (matched.blueprint as { paper_name?: unknown; stage_name?: unknown })
          : null;
      await emitDescriptiveResultNotification({
        userId: matched.user_id,
        submissionId: body.id,
        paperName: typeof blueprint?.paper_name === "string" ? blueprint.paper_name : null,
        stageName: typeof blueprint?.stage_name === "string" ? blueprint.stage_name : null,
        awardedMarks: body.marks,
        blueprintId: typeof matched.blueprint_id === "number" ? matched.blueprint_id : null,
      });
    }
  } catch (notifyErr) {
    console.error("[notifications] Unable to emit descriptive result alert.", notifyErr);
  }

  return NextResponse.json({ submission: data }, { headers });
}
