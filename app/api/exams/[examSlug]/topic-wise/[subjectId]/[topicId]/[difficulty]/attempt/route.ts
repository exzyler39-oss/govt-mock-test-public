import {
  handleTopicWiseAttemptGet,
  handleTopicWiseAttemptPost,
  type TopicWiseRouteParams,
} from "@/lib/topic-wise-test-service";

type RouteContext = {
  params: Promise<TopicWiseRouteParams>;
};

export async function GET(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseAttemptGet(request, params);
}

export async function POST(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseAttemptPost(request, params);
}
