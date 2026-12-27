export const TOPIC_MAPPING_PAGE_SIZE = 1000;
const TOPIC_FILTER_CHUNK_SIZE = 200;

export type QuestionTopicMappingRow = {
  topic_id: number;
  question_id: number;
};

export type MappingPageResult = {
  data: Array<Record<string, unknown>> | null;
  error: unknown;
};

export type FetchMappingPage = (
  idChunk: number[],
  from: number,
  to: number,
) => PromiseLike<MappingPageResult>;

function toPositiveInt(value: unknown): number | null {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/**
 * Collects all `question_topic_mappings` rows across chunked `.in(...)` filters
 * and deterministic `.range(...)` pages so PostgREST's 1,000-row cap never drops rows.
 */
export async function collectPaginatedTopicMappings(
  ids: number[],
  fetchPage: FetchMappingPage,
  pageSize: number = TOPIC_MAPPING_PAGE_SIZE,
): Promise<QuestionTopicMappingRow[]> {
  const uniqueIds = Array.from(
    new Set(
      ids
        .map((id) => Number(id))
        .filter((id) => Number.isSafeInteger(id) && id > 0),
    ),
  );
  if (uniqueIds.length === 0) return [];

  const results: QuestionTopicMappingRow[] = [];
  for (let i = 0; i < uniqueIds.length; i += TOPIC_FILTER_CHUNK_SIZE) {
    const idChunk = uniqueIds.slice(i, i + TOPIC_FILTER_CHUNK_SIZE);
    let offset = 0;
    while (true) {
      const { data, error } = await fetchPage(
        idChunk,
        offset,
        offset + pageSize - 1,
      );

      if (error) {
        throw error;
      }

      const batch = data ?? [];
      for (const row of batch) {
        const topicId = toPositiveInt(row.topic_id);
        const questionId = toPositiveInt(row.question_id);
        if (topicId !== null && questionId !== null) {
          results.push({ topic_id: topicId, question_id: questionId });
        }
      }

      if (batch.length < pageSize) {
        break;
      }
      offset += pageSize;
    }
  }

  return results;
}
