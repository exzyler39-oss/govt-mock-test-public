import ExamCatalog from "@/components/ExamCatalog";

export const revalidate = 3600;

export default async function ExamGroupCatalogPage({
  params,
}: {
  params: Promise<{ groupSlug: string }>;
}) {
  const { groupSlug } = await params;
  return (
    <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8 sm:py-14">
      <ExamCatalog groupSlug={groupSlug} />
    </main>
  );
}
