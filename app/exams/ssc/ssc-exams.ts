import type { ExamSlug } from "@/lib/exams";
import type { UiIconName } from "@/components/icons/UiIcons";

export type SscExam = {
  slug: string;
  name: string;
  description: string;
  icon: UiIconName;
  href: string;
  hasMockTests: boolean;
  mockExamSlug?: ExamSlug;
};

export const sscExams: SscExam[] = [
  {
    slug: "cgl",
    name: "SSC CGL Prelims (Tier 1)",
    description:
      "Explore SSC CGL Prelims (Tier 1) mock tests, PYQs, and topic-wise practice.",
    icon: "bar-chart",
    href: "/exams/ssc-cgl",
    hasMockTests: true,
  },
  {
    slug: "ssc-cgl-mains",
    name: "SSC CGL Mains (Tier 2)",
    description:
      "SSC CGL Mains (Tier 2) Paper I & specialized paper mock tests with configurable modules.",
    icon: "layers",
    href: "/exams/ssc/ssc-cgl-mains",
    hasMockTests: true,
    mockExamSlug: "ssc-cgl-mains",
  },
  {
    slug: "gd",
    name: "SSC GD",
    description: "Practice SSC GD mock tests and track your performance.",
    icon: "shield",
    href: "/exams/ssc/ssc-gd",
    hasMockTests: true,
    mockExamSlug: "ssc-gd",
  },
  {
    slug: "chsl",
    name: "SSC CHSL",
    description: "SSC CHSL exam details and preparation resources.",
    icon: "file-text",
    href: "/exams/ssc/ssc-chsl",
    hasMockTests: false,
    mockExamSlug: "ssc-chsl",
  },
  {
    slug: "mts",
    name: "SSC MTS",
    description: "SSC MTS exam details and preparation resources.",
    icon: "book-open",
    href: "/exams/ssc/ssc-mts",
    hasMockTests: false,
    mockExamSlug: "ssc-mts",
  },
  {
    slug: "cpo",
    name: "SSC CPO",
    description: "SSC CPO exam details and preparation resources.",
    icon: "award",
    href: "/exams/ssc/ssc-cpo",
    hasMockTests: false,
    mockExamSlug: "ssc-cpo",
  },
  {
    slug: "je",
    name: "SSC JE",
    description: "SSC JE exam details and preparation resources.",
    icon: "compass",
    href: "/exams/ssc/ssc-je",
    hasMockTests: false,
    mockExamSlug: "ssc-je",
  },
];
