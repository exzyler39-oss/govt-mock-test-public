export const STATE_LEVEL_STATES = [
  { slug: "uttar-pradesh", name: "Uttar Pradesh" },
  { slug: "bihar", name: "Bihar" },
  { slug: "rajasthan", name: "Rajasthan" },
  { slug: "madhya-pradesh", name: "Madhya Pradesh" },
  { slug: "delhi", name: "Delhi" },
] as const;

export type StateLevelState = (typeof STATE_LEVEL_STATES)[number]["slug"];

export const STATE_LEVEL_EXAMS_BY_STATE: Record<
  StateLevelState,
  readonly string[]
> = {
  "uttar-pradesh": [
    "up-police-constable",
    "up-police-si",
    "upsssc-pet",
    "upsssc-vdo",
    "uppsc",
  ],
  bihar: [
    "bihar-police-constable",
    "bihar-police-si",
    "bssc-inter-level",
    "bpsc",
  ],
  rajasthan: ["ras"],
  "madhya-pradesh": [],
  delhi: ["dsssb-tier-1"],
};

export function isStateLevelState(value: string): value is StateLevelState {
  return STATE_LEVEL_STATES.some((state) => state.slug === value);
}

export function normalizeExamSearchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[\s-]+/g, "");
}

export function filterStateLevelExams<
  T extends { slug: string; children: T[] },
>(
  exams: T[],
  state: StateLevelState,
): T[] {
  const allowedSlugs = new Set(STATE_LEVEL_EXAMS_BY_STATE[state]);

  function filterNodes(nodes: T[]): T[] {
    return nodes.flatMap((exam) => {
      const children = filterNodes(exam.children);
      if (!allowedSlugs.has(exam.slug) && children.length === 0) return [];
      return [{ ...exam, children }];
    });
  }

  return filterNodes(exams);
}
