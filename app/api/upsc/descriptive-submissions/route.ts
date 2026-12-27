import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

type BlueprintRecord = {
  id: number;
  exam_id: number;
  stage_code: string | null;
  paper_code: string | null;
  paper_name: string | null;
  duration_minutes: number | null;
  metadata: unknown;
};

type DescriptiveAnswerInput = {
  questionKey: string;
  answerText: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getMetadata(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function parseAnswers(value: unknown): DescriptiveAnswerInput[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const answers: DescriptiveAnswerInput[] = [];
  const keys = new Set<string>();
  for (const answer of value) {
    if (
      !isRecord(answer) ||
      typeof answer.questionKey !== "string" ||
      !answer.questionKey.trim() ||
      answer.questionKey.length > 160 ||
      typeof answer.answerText !== "string" ||
      answer.answerText.length > 200_000 ||
      keys.has(answer.questionKey)
    ) {
      return null;
    }
    keys.add(answer.questionKey);
    answers.push({
      questionKey: answer.questionKey,
      answerText: answer.answerText,
    });
  }
  return answers;
}

async function getUpscExamId() {
  const { data: exam, error } = await supabaseAdmin
    .from("exams")
    .select("id")
    .eq("slug", "upsc-cse")
    .eq("is_active", true)
    .maybeSingle();
  if (error) return { examId: null, error };
  return { examId: exam ? Number(exam.id) : null, error: null };
}

async function getUpscBlueprint(
  supabase: Awaited<ReturnType<typeof createClient>>,
  blueprintId: number,
) {
  const { examId, error: examError } = await getUpscExamId();
  if (examError) return { blueprint: null, error: examError };
  if (examId === null) return { blueprint: null, error: null };
  const { data, error } = await supabase
    .from("exam_blueprints")
    .select("id, exam_id, stage_code, paper_code, paper_name, duration_minutes, metadata")
    .eq("exam_id", examId)
    .eq("id", blueprintId)
    .maybeSingle();
  return {
    blueprint: data as BlueprintRecord | null,
    error,
  };
}

function isDescriptiveBlueprint(blueprint: BlueprintRecord) {
  return (
    blueprint.stage_code === "mains" &&
    getMetadata(blueprint.metadata).answer_mode === "descriptive_text"
  );
}

export async function GET(request: Request) {
  const blueprintId = Number(new URL(request.url).searchParams.get("blueprintId"));
  if (!Number.isSafeInteger(blueprintId) || blueprintId <= 0) {
    return NextResponse.json(
      { error: "A valid paper reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const supabase = await createClient();
  const { blueprint, error: blueprintError } = await getUpscBlueprint(
    supabase,
    blueprintId,
  );
  if (blueprintError) {
    console.error("Failed to load UPSC descriptive blueprint:", blueprintError);
    return NextResponse.json(
      { error: "Unable to load this paper." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!blueprint || !isDescriptiveBlueprint(blueprint)) {
    return NextResponse.json(
      { error: "This paper does not accept descriptive submissions." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { blueprint, submission: null, answers: [], optionalSubject: null },
      { headers: profileResponseHeaders },
    );
  }

  let optionalSubject: string | null = null;
  if (getMetadata(blueprint.metadata).optional_subject_required === true) {
    const { data: optionalBlueprints, error: optionalBlueprintError } = await supabase
      .from("exam_blueprints")
      .select("id")
      .eq("exam_id", blueprint.exam_id)
      .in("paper_code", ["optional-1", "optional-2"]);
    if (optionalBlueprintError) {
      console.error("Failed to resolve UPSC optional paper records:", optionalBlueprintError);
      return NextResponse.json(
      { error: "Unable to verify your optional subject." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    const optionalBlueprintIds = (optionalBlueprints ?? []).map((item) => item.id);
    const { data: priorSubmissions, error: priorSubmissionError } =
      optionalBlueprintIds.length
        ? await supabase
            .from("descriptive_submissions")
            .select("optional_subject")
            .eq("user_id", authentication.user.id)
            .in("blueprint_id", optionalBlueprintIds)
            .not("optional_subject", "is", null)
        : { data: [], error: null };
    if (priorSubmissionError) {
      console.error("Failed to load saved UPSC optional subject:", priorSubmissionError);
      return NextResponse.json(
        { error: "Unable to verify your optional subject." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    optionalSubject = priorSubmissions?.find(
      (submission) => typeof submission.optional_subject === "string",
    )?.optional_subject ?? null;
  }

  const { data: submission, error: submissionError } = await supabase
    .from("descriptive_submissions")
    .select("id, user_id, blueprint_id, status, submitted_at, evaluated_at, optional_subject, awarded_marks, evaluator_notes, created_at")
    .eq("user_id", authentication.user.id)
    .eq("blueprint_id", blueprintId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (submissionError) {
    console.error("Failed to load UPSC descriptive submission:", submissionError);
    return NextResponse.json(
      { error: "Unable to load this paper draft." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  if (!submission) {
    return NextResponse.json(
      { blueprint, submission: null, answers: [], optionalSubject },
      { headers: profileResponseHeaders },
    );
  }

  const { data: answers, error: answersError } = await supabase
    .from("descriptive_answers")
    .select("id, question_key, answer_text, awarded_marks, evaluator_notes, evaluated_at")
    .eq("submission_id", submission.id)
    .order("question_key", { ascending: true });
  if (answersError) {
    console.error("Failed to load UPSC descriptive answers:", answersError);
    return NextResponse.json(
      { error: "Unable to load saved answers." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { blueprint, submission, answers: answers ?? [], optionalSubject },
    { headers: profileResponseHeaders },
  );
}

export async function POST(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "A valid paper action is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  if (!isRecord(body) || typeof body.action !== "string") {
    return NextResponse.json(
      { error: "A valid paper action is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const supabase = await createClient();
  const userId = authentication.user.id;

  if (body.action === "start") {
    const blueprintId = Number(body.blueprintId);
    if (!Number.isSafeInteger(blueprintId) || blueprintId <= 0) {
      return NextResponse.json(
        { error: "A valid paper reference is required." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    const { blueprint, error: blueprintError } = await getUpscBlueprint(
      supabase,
      blueprintId,
    );
    if (blueprintError) {
      console.error("Failed to load UPSC descriptive blueprint:", blueprintError);
      return NextResponse.json(
        { error: "Unable to load this paper." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    if (!blueprint || !isDescriptiveBlueprint(blueprint)) {
      return NextResponse.json(
        { error: "This paper does not accept descriptive submissions." },
        { status: 404, headers: profileResponseHeaders },
      );
    }

    const optionalRequired =
      getMetadata(blueprint.metadata).optional_subject_required === true;
    const optionalSubject =
      typeof body.optionalSubject === "string"
        ? body.optionalSubject.trim()
        : "";
    if (optionalRequired && (optionalSubject.length < 2 || optionalSubject.length > 120)) {
      return NextResponse.json(
        { error: "Select an optional subject before starting this paper." },
        { status: 400, headers: profileResponseHeaders },
      );
    }

    if (optionalRequired) {
      const { examId, error: examError } = await getUpscExamId();
      if (examError || examId === null) {
        console.error("Failed to resolve UPSC optional paper records:", examError);
        return NextResponse.json(
          { error: "Unable to verify your optional subject." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      const { data: optionalBlueprints, error: optionalBlueprintError } = await supabase
        .from("exam_blueprints")
        .select("id")
        .eq("exam_id", examId)
        .in("paper_code", ["optional-1", "optional-2"]);
      if (optionalBlueprintError) {
        console.error("Failed to resolve UPSC optional papers:", optionalBlueprintError);
        return NextResponse.json(
          { error: "Unable to verify your optional subject." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      const optionalBlueprintIds = (optionalBlueprints ?? []).map((item) => item.id);
      const { data: priorSubmissions, error: priorSubmissionError } =
        optionalBlueprintIds.length
          ? await supabase
              .from("descriptive_submissions")
              .select("optional_subject")
              .eq("user_id", userId)
              .in("blueprint_id", optionalBlueprintIds)
              .not("optional_subject", "is", null)
          : { data: [], error: null };
      if (priorSubmissionError) {
        console.error("Failed to verify saved UPSC optional subject:", priorSubmissionError);
        return NextResponse.json(
          { error: "Unable to verify your optional subject." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      const existingSubject = priorSubmissions?.find(
        (submission) => typeof submission.optional_subject === "string",
      )?.optional_subject;
      if (
        typeof existingSubject === "string" &&
        existingSubject.trim().toLocaleLowerCase() !== optionalSubject.toLocaleLowerCase()
      ) {
        return NextResponse.json(
          { error: `Your optional papers are already set to ${existingSubject}.` },
          { status: 409, headers: profileResponseHeaders },
        );
      }
    }

    const { data: existingDraft, error: draftError } = await supabase
      .from("descriptive_submissions")
      .select("*")
      .eq("user_id", userId)
      .eq("blueprint_id", blueprintId)
      .eq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (draftError) {
      console.error("Failed to load existing UPSC draft:", draftError);
      return NextResponse.json(
        { error: "Unable to load your paper draft." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    if (existingDraft) {
      return NextResponse.json(
        { blueprint, submission: existingDraft },
        { headers: profileResponseHeaders },
      );
    }

    const { data: submission, error: insertError } = await supabase
      .from("descriptive_submissions")
      .insert({
        user_id: userId,
        blueprint_id: blueprintId,
        optional_subject: optionalRequired ? optionalSubject : null,
        status: "draft",
        awarded_marks: null,
        evaluator_notes: null,
        evaluated_at: null,
      })
      .select("*")
      .single();
    if (insertError) {
      console.error("Failed to start UPSC descriptive submission:", insertError);
      return NextResponse.json(
        { error: "Unable to start this paper." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    return NextResponse.json(
      { blueprint, submission },
      { status: 201, headers: profileResponseHeaders },
    );
  }

  const submissionId = body.submissionId;
  if (typeof submissionId !== "string" || !submissionId.trim()) {
    return NextResponse.json(
      { error: "A valid draft reference is required." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const { data: submission, error: submissionError } = await supabase
    .from("descriptive_submissions")
    .select("*")
    .eq("id", submissionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (submissionError) {
    console.error("Failed to verify UPSC draft ownership:", submissionError);
    return NextResponse.json(
      { error: "Unable to verify your paper draft." },
      { status: 500, headers: profileResponseHeaders },
    );
  }
  if (!submission) {
    return NextResponse.json(
      { error: "Paper draft not found." },
      { status: 404, headers: profileResponseHeaders },
    );
  }

  if (body.action === "save-draft") {
    if (submission.status !== "draft") {
      return NextResponse.json(
        { error: "This paper has already been submitted." },
        { status: 409, headers: profileResponseHeaders },
      );
    }
    const answers = parseAnswers(body.answers);
    if (!answers) {
      return NextResponse.json(
        { error: "Answers must have unique question keys and valid text." },
        { status: 400, headers: profileResponseHeaders },
      );
    }
    const blueprintId = Number(submission.blueprint_id);
    const { blueprint: draftBlueprint, error: draftBlueprintError } =
      await getUpscBlueprint(supabase, blueprintId);
    if (draftBlueprintError || !draftBlueprint) {
      console.error("Failed to load blueprint for UPSC draft timing:", draftBlueprintError);
      return NextResponse.json(
        { error: "Unable to verify this paper's time limit." },
        { status: 500, headers: profileResponseHeaders },
      );
    }
    const createdAt = Date.parse(String(submission.created_at ?? ""));
    const durationSeconds = Math.max(0, Number(draftBlueprint.duration_minutes) * 60);
    if (
      !Number.isFinite(createdAt) ||
      durationSeconds <= 0 ||
      Date.now() >= createdAt + durationSeconds * 1000
    ) {
      return NextResponse.json(
        { error: "Paper time has ended. Submit the saved draft to complete this paper." },
        { status: 409, headers: profileResponseHeaders },
      );
    }
    if (answers.length > 0) {
      const { error: answerError } = await supabase
        .from("descriptive_answers")
        .upsert(
          answers.map((answer) => ({
            submission_id: submissionId,
            question_key: answer.questionKey,
            answer_text: answer.answerText,
          })),
          { onConflict: "submission_id,question_key" },
        );
      if (answerError) {
        console.error("Failed to save UPSC descriptive answers:", answerError);
        return NextResponse.json(
          { error: "Unable to save your answer draft." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
    }
    return NextResponse.json(
      { saved: true, submission },
      { headers: profileResponseHeaders },
    );
  }

  if (body.action === "submit") {
    if (submission.status === "draft") {
      const { data: answers, error: answersError } = await supabase
        .from("descriptive_answers")
        .select("id, answer_text")
        .eq("submission_id", submissionId);
      if (answersError) {
        console.error("Failed to verify UPSC answers before submit:", answersError);
        return NextResponse.json(
          { error: "Unable to verify saved answers." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      if (!(answers ?? []).some((answer) => answer.answer_text.trim())) {
        return NextResponse.json(
          { error: "Write at least one answer before submitting this paper." },
          { status: 400, headers: profileResponseHeaders },
        );
      }
      const { data: updated, error: updateError } = await supabase
        .from("descriptive_submissions")
        .update({ status: "submitted", submitted_at: new Date().toISOString() })
        .eq("id", submissionId)
        .eq("user_id", userId)
        .eq("status", "draft")
        .select("*")
        .maybeSingle();
      if (updateError) {
        console.error("Failed to submit UPSC descriptive paper:", updateError);
        return NextResponse.json(
          { error: "Unable to submit this paper." },
          { status: 500, headers: profileResponseHeaders },
        );
      }
      if (!updated) {
        return NextResponse.json(
          { error: "This paper changed before submission. Reload and try again." },
          { status: 409, headers: profileResponseHeaders },
        );
      }
      return NextResponse.json(
        { submitted: true, submission: updated },
        { headers: profileResponseHeaders },
      );
    }
    return NextResponse.json(
      { submitted: true, submission },
      { headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { error: "Unsupported paper action." },
    { status: 400, headers: profileResponseHeaders },
  );
}