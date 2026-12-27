type CachedPublicTestsEntry = {
  expiresAt: number;
  baseTests: Array<
    Record<string, unknown> & { id: number; access_type: "free" | "premium" }
  >;
  invalidTests: Array<{ slug: string; issues: unknown[] }>;
};

export const publicExamTestsCache = new Map<string, CachedPublicTestsEntry>();

export function getCachedPublicExamTests(
  cacheKey: string,
): CachedPublicTestsEntry | null {
  const entry = publicExamTestsCache.get(cacheKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    publicExamTestsCache.delete(cacheKey);
    return null;
  }
  return entry;
}

export function setCachedPublicExamTests(
  cacheKey: string,
  entry: CachedPublicTestsEntry,
): void {
  if (publicExamTestsCache.size > 60) {
    publicExamTestsCache.clear();
  }
  publicExamTestsCache.set(cacheKey, entry);
}

export function invalidatePublicExamTestsCache(examSlug?: string): void {
  if (!examSlug) {
    publicExamTestsCache.clear();
    return;
  }
  const prefix = `${examSlug}::`;
  for (const key of publicExamTestsCache.keys()) {
    if (key.startsWith(prefix)) {
      publicExamTestsCache.delete(key);
    }
  }
}

export async function invalidatePublicCatalogAndTestCaches(
  examSlug?: string,
): Promise<void> {
  invalidatePublicExamTestsCache(examSlug);
  try {
    const { revalidatePath } = await import("next/cache");
    revalidatePath("/api/exams/catalog");
    revalidatePath("/api/global-search");
  } catch {
    // Ignore outside Next.js server request lifecycle (e.g. Node unit tests).
  }
}
