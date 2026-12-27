import { notFound } from "next/navigation";
import ExamMockListing from "@/components/ExamMockListing";
import {
  BANKING_EXAM_SLUGS,
  type ExamSlug,
} from "@/lib/exams";

export function generateStaticParams() {
  return BANKING_EXAM_SLUGS.map((examSlug) => ({ examSlug }));
}

export default async function BankingExamPage({
  params,
}: {
  params: Promise<{ examSlug: string }>;
}) {
  const { examSlug } = await params;

  if (!BANKING_EXAM_SLUGS.includes(examSlug as (typeof BANKING_EXAM_SLUGS)[number])) {
    notFound();
  }

  return <ExamMockListing examSlug={examSlug as ExamSlug} />;
}
