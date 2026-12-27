import {
  handleTopicWiseAttemptAnswerPost,
  type TopicWiseRouteParams,
} from "@/lib/topic-wise-test-service";

type RouteContext = {
  params: Promise<TopicWiseRouteParams>;
};

export async function POST(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseAttemptAnswerPost(request, params);
}
