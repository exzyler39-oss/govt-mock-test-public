export type TopicListItem = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  display_order?: number;
  questionCount?: number;
};

export type TopicCategoryGroup<T extends TopicListItem = TopicListItem> = {
  key: string;
  letter: string;
  title: string;
  topics: Array<{
    topic: T;
    orderNumber: number;
    cleanDescription: string | null;
  }>;
};

const CATEGORY_PREFIX_RE = /^Category:\s*(.+)$/i;
const PIPE_CATEGORY_RE = /^[^|]+\|\s*(.+)$/;

export function extractTopicCategory(description: string | null | undefined): string | null {
  if (typeof description !== "string") return null;
  const trimmed = description.trim();
  if (!trimmed) return null;
  const match = trimmed.match(CATEGORY_PREFIX_RE) ?? trimmed.match(PIPE_CATEGORY_RE);
  if (!match) return null;
  const categoryName = match[1].trim();
  return categoryName.length > 0 ? categoryName : null;
}

export function groupTopicsByCategory<T extends TopicListItem>(
  topics: T[],
): {
  categorized: boolean;
  groups: TopicCategoryGroup<T>[];
} {
  if (topics.length === 0) {
    return { categorized: false, groups: [] };
  }

  const hasCategoryMetadata = topics.some(
    (topic) => extractTopicCategory(topic.description) !== null,
  );
  if (!hasCategoryMetadata) {
    return {
      categorized: false,
      groups: [
        {
          key: "all",
          letter: "",
          title: "",
          topics: topics.map((topic, index) => ({
            topic,
            orderNumber:
              typeof topic.display_order === "number" && topic.display_order > 0
                ? topic.display_order
                : index + 1,
            cleanDescription: topic.description,
          })),
        },
      ],
    };
  }

  const groupMap = new Map<
    string,
    {
      title: string;
      topics: Array<{
        topic: T;
        orderNumber: number;
        cleanDescription: string | null;
      }>;
    }
  >();

  topics.forEach((topic, index) => {
    const categoryName = extractTopicCategory(topic.description) ?? "General Topics";
    const key = categoryName.toLowerCase();
    const existing = groupMap.get(key) ?? {
      title: categoryName,
      topics: [],
    };
    const isCategoryOnlyDescription = extractTopicCategory(topic.description) !== null;
    existing.topics.push({
      topic,
      orderNumber:
        typeof topic.display_order === "number" && topic.display_order > 0
          ? topic.display_order
          : index + 1,
      cleanDescription: isCategoryOnlyDescription ? null : topic.description,
    });
    groupMap.set(key, existing);
  });

  const groups: TopicCategoryGroup<T>[] = Array.from(groupMap.entries()).map(
    ([key, value], groupIndex) => ({
      key,
      letter: String.fromCharCode(65 + (groupIndex % 26)),
      title: value.title,
      topics: value.topics,
    }),
  );

  return {
    categorized: true,
    groups,
  };
}
