import { notFound, redirect } from "next/navigation";
import MockTestEngine from "@/components/MockTestEngine";
import SharedLayoutSurface from "@/components/motion/SharedLayoutSurface";
import { isExamSlug } from "@/lib/exams";
import { createClient } from "@/lib/supabase/server";
import { resolveMockTestReference } from "@/lib/test-access";
import { getMockTestLayoutId } from "@/lib/spatial-motion";

export default async function MockTestRoute({
  params,
  searchParams,
}: {
  params: Promise<{ examSlug: string; mockId: string }>;
  searchParams: Promise<{
    branch?: string | string[];
    answerVisibilityMode?: string | string[];
    room?: string | string[];
  }>;
}) {
  const { examSlug, mockId } = await params;
  const query = await searchParams;
  const branch = query.branch;
  const selectedBranch = Array.isArray(branch)
    ? branch[0] ?? null
    : branch ?? null;
  const rawMode = query.answerVisibilityMode;
  const requestedAnswerVisibilityMode = Array.isArray(rawMode)
    ? rawMode[0] ?? null
    : rawMode ?? null;
  const rawRoom = query.room;
  const playTogetherRoomCode = Array.isArray(rawRoom)
    ? rawRoom[0] ?? null
    : rawRoom ?? null;

  if (!isExamSlug(examSlug)) {
    notFound();
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const resolvedTest = await resolveMockTestReference(examSlug, mockId);
  if (!resolvedTest) notFound();
  if (mockId !== resolvedTest.canonicalIdentifier) {
    const canonicalQuery = new URLSearchParams();
    if (selectedBranch) canonicalQuery.set("branch", selectedBranch);
    if (requestedAnswerVisibilityMode) {
      canonicalQuery.set(
        "answerVisibilityMode",
        requestedAnswerVisibilityMode,
      );
    }
    if (playTogetherRoomCode) {
      canonicalQuery.set("room", playTogetherRoomCode);
    }
    const queryString = canonicalQuery.toString();
    redirect(
      `/test/${examSlug}/${resolvedTest.canonicalIdentifier}${
        queryString ? `?${queryString}` : ""
      }`,
    );
  }

  return (
    <SharedLayoutSurface
      layoutId={getMockTestLayoutId(
        examSlug,
        resolvedTest.test.id,
      )}
    >
      <MockTestEngine
        key={`${examSlug}/${mockId}/${selectedBranch ?? ""}/${requestedAnswerVisibilityMode ?? "exam"}/${playTogetherRoomCode ?? ""}`}
        examSlug={examSlug}
        mockId={mockId}
        selectedBranch={selectedBranch}
        requestedAnswerVisibilityMode={requestedAnswerVisibilityMode}
        playTogetherRoomCode={playTogetherRoomCode}
      />
    </SharedLayoutSurface>
  );
}
