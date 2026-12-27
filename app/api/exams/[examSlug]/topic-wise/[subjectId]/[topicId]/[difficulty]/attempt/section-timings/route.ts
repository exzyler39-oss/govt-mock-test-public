import {
  handleTopicWiseSectionTimingsGet,
  handleTopicWiseSectionTimingsPost,
  type TopicWiseRouteParams,
} from "@/lib/topic-wise-test-service";

type RouteContext = {
  params: Promise<TopicWiseRouteParams>;
};

export async function GET(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseSectionTimingsGet(request, params);
}

export async function POST(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleTopicWiseSectionTimingsPost(request, params);
}
