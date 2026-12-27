import ExamCatalog from "@/components/ExamCatalog";
import UPSCExamExperience from "@/components/upsc/UPSCExamExperience";

export const revalidate = 3600;

export default async function CatalogPathPage({
  params,
}: {
  params: Promise<{ groupSlug: string; path: string[] }>;
}) {
  const { groupSlug, path } = await params;
  if (groupSlug === "upsc-civil-services" && path[0] === "upsc-cse") {
    return <UPSCExamExperience pathSegments={path.slice(1)} />;
  }

  return (
    <main className="min-h-screen bg-[#020617] px-4 py-10 text-white sm:px-8 sm:py-14">
      <ExamCatalog groupSlug={groupSlug} pathSegments={path} />
    </main>
  );
}
