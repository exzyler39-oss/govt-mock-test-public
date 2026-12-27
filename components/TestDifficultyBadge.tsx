import type { TestDifficulty } from "@/lib/mock-tests";

const difficultyStyles: Record<TestDifficulty, string> = {
  easy: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200",
  moderate: "border-blue-300/20 bg-blue-300/10 text-blue-200",
  hard: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};

const difficultyLabels: Record<TestDifficulty, string> = {
  easy: "Easy",
  moderate: "Moderate",
  hard: "Hard",
};

export default function TestDifficultyBadge({
  difficulty,
}: {
  difficulty: TestDifficulty;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${difficultyStyles[difficulty]}`}
    >
      Level · {difficultyLabels[difficulty]}
    </span>
  );
}
