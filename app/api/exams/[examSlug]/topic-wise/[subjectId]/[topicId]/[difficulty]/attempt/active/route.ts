import {
  handleTopicWiseAttemptActiveGet,
  type TopicWiseRouteParams,
} from "@/lib/topic-wise-test-service";

type RouteContext = {
  params: Promise<TopicWiseRouteParams>;
};

export async function GET(_request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseAttemptActiveGet(params);
}
