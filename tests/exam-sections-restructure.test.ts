import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  formatPyqQuestionLabel,
  isPyqTestRecord,
} from "../lib/chapter-wise-pyq";
import {
  CANONICAL_EXAM_SECTIONS,
  getExamSectionCtaLabel,
  getExamSectionDescription,
  getExamSectionHref,
  normalizeExamCategories,
} from "../lib/exam-sections";

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("normalizeExamCategories outputs all 6 independent exam sections in exact required order", () => {
  const fromDb = normalizeExamCategories([
    { code: "pyq", name: "PYQs", description: null, display_order: 2 },
    {
      code: "general_mock",
      name: "General Mock Test",
      description: null,
      display_order: 1,
    },
    {
      code: "most_expected",
      name: "Most Expected",
      description: null,
      display_order: 3,
    },
    {
      code: "topic_wise",
      name: "Topic-wise Questions",
      description: null,
      display_order: 4,
    },
  ]);

  assert.equal(fromDb.length, 6);
  assert.deepEqual(
    fromDb.map((item) => item.name),
    [
      "General Mock Test",
      "PYQs",
      "Most Expected",
      "Topic Wise Questions",
      "Chapter Wise PYQ",
      "Custom Paper Builder",
    ],
  );
  assert.deepEqual(
    fromDb.map((item) => item.code),
    CANONICAL_EXAM_SECTIONS.map((item) => item.code),
  );
  assert.equal(
    getExamSectionHref("/exams/catalog/ssc/ssc-cgl", "ssc-cgl", "general_mock"),
    "/exams/catalog/ssc/ssc-cgl/general_mock",
  );
  assert.equal(
    getExamSectionHref("/exams/catalog/ssc/ssc-cgl", "ssc-cgl", "topic_wise"),
    "/exams/topic-wise/ssc-cgl",
  );
  assert.equal(
    getExamSectionHref(
      "/exams/catalog/ssc/ssc-cgl",
      "ssc-cgl",
      "chapter_wise_pyq",
    ),
    "/exams/chapter-wise-pyq/ssc-cgl",
  );
  assert.equal(
    getExamSectionHref(
      "/exams/catalog/ssc/ssc-cgl",
      "ssc-cgl",
      "custom_paper_builder",
    ),
    "/exams/custom-paper-builder/ssc-cgl",
  );
  assert.equal(getExamSectionCtaLabel("chapter_wise_pyq"), "Browse chapters");
  assert.equal(getExamSectionCtaLabel("custom_paper_builder"), "Open builder");
  assert.match(
    getExamSectionDescription({ code: "chapter_wise_pyq" }),
    /chapter by chapter/i,
  );
});

test("TopicWiseExplorer is focused solely on topic-wise practice while CustomPaperBuilderExplorer hosts all 4 builder sections", () => {
  const topicExplorer = readRepoFile("components/topic-wise/TopicWiseExplorer.tsx");
  assert.doesNotMatch(topicExplorer, /CustomPaperBuilderWorkspace/);
  assert.doesNotMatch(topicExplorer, /Automatic Paper Builder/);
  assert.doesNotMatch(topicExplorer, /Manual Paper Builder/);
  assert.doesNotMatch(topicExplorer, /Saved Papers/);
  assert.doesNotMatch(topicExplorer, /Paper History/);

  const customExplorer = readRepoFile(
    "components/custom-papers/CustomPaperBuilderExplorer.tsx",
  );
  assert.match(customExplorer, /Automatic Paper Builder/);
  assert.match(customExplorer, /Manual Paper Builder/);
  assert.match(customExplorer, /Saved Papers/);
  assert.match(customExplorer, /Paper History/);
  assert.match(customExplorer, /CustomPaperBuilderWorkspace/);

  const workspaceSource = readRepoFile(
    "components/topic-wise/CustomPaperBuilderWorkspace.tsx",
  );
  assert.match(workspaceSource, /activeTab === "saved"/);
  assert.match(workspaceSource, /activeTab === "history"/);
  assert.match(workspaceSource, /papers\.filter\(\(paper\) => paper\.isSaved\)/);
  assert.match(workspaceSource, /\/api\/custom-papers/);

  // Existing bookmarked custom paper routes under topic-wise remain preserved
  assert.ok(
    fs.existsSync(
      path.join(
        process.cwd(),
        "app/exams/topic-wise/[examSlug]/custom/[paperId]/page.tsx",
      ),
    ),
  );
  assert.ok(
    fs.existsSync(
      path.join(
        process.cwd(),
        "app/exams/custom-paper-builder/[examSlug]/custom/[paperId]/page.tsx",
      ),
    ),
  );
});

test("Chapter Wise PYQ strictly isolates PYQ tests and excludes topic_wise and general_mock tests", () => {
  assert.equal(isPyqTestRecord({ content_category: "pyq", exam_year: null }), true);
  assert.equal(
    isPyqTestRecord({ content_category: "general_mock", exam_year: 2023 }),
    true,
  );
  assert.equal(
    isPyqTestRecord({ content_category: "topic_wise", exam_year: null }),
    false,
  );
  assert.equal(
    isPyqTestRecord({ content_category: "general_mock", exam_year: null }),
    false,
  );
  assert.equal(
    isPyqTestRecord({ content_category: "most_expected", exam_year: null }),
    false,
  );

  assert.equal(
    formatPyqQuestionLabel({
      content_category: "pyq",
      exam_year: 2023,
      exam_shift: "Shift 1",
      paper_label: "Tier I",
    }),
    "PYQ · 2023 · Shift 1 · Tier I",
  );
  assert.equal(
    formatPyqQuestionLabel({ content_category: "topic_wise", exam_year: null }),
    null,
  );

  const sharedRouteSource = readRepoFile("lib/topic-wise-practice-route.ts");
  assert.match(sharedRouteSource, /isPyqTestRecord/);
  assert.match(sharedRouteSource, /chapter_wise_pyq/);

  const chapterRouteSource = readRepoFile(
    "app/api/exams/[examSlug]/chapter-wise-pyq/route.ts",
  );
  assert.match(chapterRouteSource, /chapter_wise_pyq/);
});
