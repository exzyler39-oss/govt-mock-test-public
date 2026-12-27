import { notFound, redirect } from "next/navigation";
import MockTestEngine from "@/components/MockTestEngine";
import SharedLayoutSurface from "@/components/motion/SharedLayoutSurface";
import { createClient } from "@/lib/supabase/server";
import { resolveMockTestReference } from "@/lib/test-access";
import { getMockTestLayoutId } from "@/lib/spatial-motion";

export default async function SscCglMockTestPage({
  params,
  searchParams,
}: {
  params: Promise<{ mockId: string }>;
  searchParams: Promise<{
    branch?: string | string[];
    answerVisibilityMode?: string | string[];
    room?: string | string[];
  }>;
}) {
  const { mockId } = await params;
  const query = await searchParams;
  const rawBranch = query.branch;
  const selectedBranch = Array.isArray(rawBranch)
    ? rawBranch[0] ?? null
    : rawBranch ?? null;
  const rawMode = query.answerVisibilityMode;
  const requestedAnswerVisibilityMode = Array.isArray(rawMode)
    ? rawMode[0] ?? null
    : rawMode ?? null;
  const rawRoom = query.room;
  const playTogetherRoomCode = Array.isArray(rawRoom)
    ? rawRoom[0] ?? null
    : rawRoom ?? null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const resolvedTest = await resolveMockTestReference("ssc-cgl", mockId);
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
      `/test/ssc-cgl/${resolvedTest.canonicalIdentifier}${
        queryString ? `?${queryString}` : ""
      }`,
    );
  }

  return (
    <SharedLayoutSurface
      layoutId={getMockTestLayoutId(
        "ssc-cgl",
        resolvedTest.test.id,
      )}
    >
      <MockTestEngine
        key={`${mockId}/${selectedBranch ?? ""}/${requestedAnswerVisibilityMode ?? "exam"}/${playTogetherRoomCode ?? ""}`}
        examSlug="ssc-cgl"
        mockId={mockId}
        selectedBranch={selectedBranch}
        requestedAnswerVisibilityMode={requestedAnswerVisibilityMode}
        playTogetherRoomCode={playTogetherRoomCode}
      />
    </SharedLayoutSurface>
  );
}
