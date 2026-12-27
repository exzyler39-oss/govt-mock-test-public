import {
  handlePracticeGet,
  handlePracticePost,
} from "@/lib/topic-wise-practice-route";

type RouteContext = {
  params: Promise<{ examSlug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  return handlePracticeGet(request, context, "chapter_wise_pyq");
}

export async function POST(request: Request, context: RouteContext) {
  return handlePracticePost(request, context, "chapter_wise_pyq");
}
