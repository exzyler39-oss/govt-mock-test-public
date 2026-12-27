import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  loadAccessibleTopicQuestionPool,
  loadStudentQuestionContext,
} from "@/lib/custom-papers/generator";
import {
  isDifficultyMode,
  isManualStatusFilter,
  normalizePositiveIntArray,
} from "@/lib/custom-papers/types";

const responseHeaders = { "Cache-Control": "private, no-store" };
const PAGE_SIZE = 20;

function parseIdList(value: string | null): number[] {
  if (!value) return [];
  return normalizePositiveIntArray(
    value
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((num) => Number.isSafeInteger(num) && num > 0),
  );
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Sign in to browse questions for your manual paper." },
      { status: 401, headers: responseHeaders },
    );
  }

  const params = new URL(request.url).searchParams;
  const sourceExamIds = parseIdList(params.get("sourceExamIds"));
  const subjectIds = parseIdList(params.get("subjectIds"));
  const topicIds = parseIdList(params.get("topicIds"));
  const difficultyParam = params.get("difficulty") ?? "mixed";
  const difficulty = isDifficultyMode(difficultyParam)
    ? difficultyParam
    : "mixed";
  const statusParam = params.get("status") ?? "all";
  const status = isManualStatusFilter(statusParam) ? statusParam : "all";
  const search = (params.get("search") ?? "").trim().toLowerCase();
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);

  try {
    const [pool, studentContext] = await Promise.all([
      loadAccessibleTopicQuestionPool({
        userId: user.id,
        sourceExamIds,
        subjectIds,
        topicIds,
      }),
      loadStudentQuestionContext(user.id),
    ]);

    const seenHashes = new Set<string>();
    const filtered = pool.filter((question) => {
      if (seenHashes.has(question.contentHash)) return false;
      seenHashes.add(question.contentHash);

      if (difficulty !== "mixed" && question.difficulty !== difficulty) {
        return false;
      }

      if (search) {
        const text = `${question.questionText} ${question.topicName ?? ""} ${question.subjectName ?? ""}`.toLowerCase();
        if (!text.includes(search)) return false;
      }

      const history = studentContext.historyByQuestionId.get(question.id);
      const isBookmarked = studentContext.bookmarkedQuestionIds.has(question.id);
      const attemptCount = history?.attemptCount ?? 0;

      if (status === "unattempted" && attemptCount > 0) return false;
      if (status === "attempted" && attemptCount === 0) return false;
      if (
        status === "incorrect" &&
        history?.lastAnswerStatus !== "incorrect"
      ) {
        return false;
      }
      if (status === "bookmarked" && !isBookmarked) return false;

      return true;
    });

    const offset = (page - 1) * PAGE_SIZE;
    const slice = filtered.slice(offset, offset + PAGE_SIZE);
    const hasNextPage = offset + PAGE_SIZE < filtered.length;

    // Never expose total bank counts or answer keys/explanations here
    const questions = slice.map((question) => {
      const history = studentContext.historyByQuestionId.get(question.id);
      return {
        id: question.id,
        examId: question.examId,
        examName: question.examName,
        subjectId: question.subjectId,
        subjectName: question.subjectName ?? question.section,
        topicId: question.topicId,
        topicName: question.topicName ?? "General",
        difficulty: question.difficulty,
        questionText: question.questionText,
        optionA: question.optionA,
        optionB: question.optionB,
        optionC: question.optionC,
        optionD: question.optionD,
        isBookmarked: studentContext.bookmarkedQuestionIds.has(question.id),
        attemptCount: history?.attemptCount ?? 0,
        viewCount: history?.viewCount ?? 0,
        lastAnswerStatus: history?.lastAnswerStatus ?? null,
      };
    });

    return NextResponse.json(
      {
        questions,
        page,
        pageSize: PAGE_SIZE,
        hasPreviousPage: page > 1,
        hasNextPage,
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("Failed to list manual builder questions:", error);
    return NextResponse.json(
      { error: "Unable to load filtered questions." },
      { status: 500, headers: responseHeaders },
    );
  }
}
