export function getDistinctDisplayMetadata(
  values: readonly (string | number | null | undefined)[],
): string[] {
  const seen = new Set<string>();

  return values.flatMap((value) => {
    if (value === null || value === undefined) return [];

    const displayValue = String(value).trim();
    const normalizedValue = displayValue.toLowerCase();
    if (!displayValue || seen.has(normalizedValue)) return [];

    seen.add(normalizedValue);
    return [displayValue];
  });
}
