import {
  handlePracticeGet,
  handlePracticePost,
} from "@/lib/topic-wise-practice-route";

type RouteContext = {
  params: Promise<{ examSlug: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  return handlePracticeGet(request, context, "topic_wise");
}

export async function POST(request: Request, context: RouteContext) {
  return handlePracticePost(request, context, "topic_wise");
}
