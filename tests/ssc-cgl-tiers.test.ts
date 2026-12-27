import assert from "node:assert/strict";
import test from "node:test";
import {
  EXAMS,
  getExamConfiguration,
  getExamFromTestSlug,
  getMockIdFromTestSlug,
  getTestRuntimeConfig,
  isExamSlug,
} from "../lib/exams";
import {
  prepareTestWithBlueprint,
  type ExamBlueprint,
} from "../lib/exam-blueprints";
import { sscExams } from "../app/exams/ssc/ssc-exams";

test("SSC CGL Prelims (Tier 1) preserves canonical ssc-cgl slug and identity", () => {
  assert.equal(isExamSlug("ssc-cgl"), true);
  assert.equal(EXAMS["ssc-cgl"].name, "SSC CGL Prelims (Tier 1)");
  assert.equal(EXAMS["ssc-cgl"].overviewTitle, "SSC CGL Prelims (Tier 1)");
  assert.equal(EXAMS["ssc-cgl-pre"].name, "SSC CGL Prelims (Tier 1)");

  const tier1Config = getExamConfiguration("ssc-cgl");
  assert.equal(tier1Config.name, "SSC CGL Prelims (Tier 1)");
  assert.equal(tier1Config.totalQuestions, 100);
  assert.equal(tier1Config.scorePerCorrect, 2);
  assert.equal(tier1Config.negativeMarks, 0.5);

  const tier1Listing = sscExams.find((entry) => entry.slug === "cgl");
  assert.ok(tier1Listing);
  assert.equal(tier1Listing.name, "SSC CGL Prelims (Tier 1)");
  assert.equal(tier1Listing.href, "/exams/ssc-cgl");
});

test("SSC CGL Mains (Tier 2) is configured as a separate exam with Paper I defaults", () => {
  assert.equal(isExamSlug("ssc-cgl-mains"), true);
  assert.equal(EXAMS["ssc-cgl-mains"].name, "SSC CGL Mains (Tier 2)");
  assert.equal(
    EXAMS["ssc-cgl-mains"].overviewTitle,
    "SSC CGL Mains (Tier 2)",
  );
  assert.equal(EXAMS["ssc-cgl-mains"].totalQuestions, 150);
  assert.equal(EXAMS["ssc-cgl-mains"].durationSeconds, 135 * 60);
  assert.equal(EXAMS["ssc-cgl-mains"].scorePerCorrect, 3);
  assert.equal(EXAMS["ssc-cgl-mains"].negativeMarks, 1);

  const tier2Listing = sscExams.find(
    (entry) => entry.slug === "ssc-cgl-mains",
  );
  assert.ok(tier2Listing);
  assert.equal(tier2Listing.name, "SSC CGL Mains (Tier 2)");
  assert.equal(tier2Listing.mockExamSlug, "ssc-cgl-mains");
  assert.equal(tier2Listing.hasMockTests, true);
});

test("Test slug resolution strictly separates Tier 1 (ssc-cgl) from Tier 2 (ssc-cgl-mains)", () => {
  assert.deepEqual(getExamFromTestSlug("ssc-cgl-mock-01"), {
    examSlug: "ssc-cgl",
    mockId: "mock-01",
  });
  assert.deepEqual(getExamFromTestSlug("ssc-cgl-mains-mock-01"), {
    examSlug: "ssc-cgl-mains",
    mockId: "mock-01",
  });
  assert.deepEqual(getExamFromTestSlug("ssc-cgl-mains-paper-2-stat-01"), {
    examSlug: "ssc-cgl-mains",
    mockId: "paper-2-stat-01",
  });
  assert.equal(
    getMockIdFromTestSlug("ssc-cgl-mains-mock-01", "ssc-cgl"),
    null,
  );
  assert.equal(
    getMockIdFromTestSlug("ssc-cgl-mock-01", "ssc-cgl-mains"),
    null,
  );
});

test("prepareTestWithBlueprint treats Admin-configured verified tests as single source of truth", () => {

  const tier2Blueprint: ExamBlueprint = {
    id: 3,
    exam_id: 3,
    variant_code: null,
    variant_name: null,
    stage_code: "tier_2",
    stage_name: "Tier 2",
    paper_code: "paper_1",
    paper_name: "Paper I",
    session_code: "session_1",
    session_name: "Session I",
    duration_minutes: 135,
    total_questions: 150,
    total_marks: 450,
    correct_marks: 3,
    negative_marks: 1,
    timing_mode: "sectioned",
    is_skill_test: false,
    display_order: 1,
    notes: null,
    metadata: {},
    sections: [
      {
        id: 1,
        blueprint_id: 3,
        section_code: "section-1",
        section_name: "Section I (Maths + Reasoning)",
        question_count: 60,
        total_marks: 180,
        duration_minutes: 60,
        correct_marks: 3,
        negative_marks: 1,
        display_order: 1,
        metadata: {},
      },
    ],
  };

  const adminCustomPaper = {
    id: 999,
    exam_id: 3,
    slug: "ssc-cgl-mains-custom-paper-2",
    title: "SSC CGL Mains (Tier 2) — Custom Statistics Mock",
    duration_minutes: 120,
    total_questions: 100,
    marks_per_question: 2,
    negative_marks: 0.5,
    total_marks: 200,
    timing_mode: "overall",
    configuration_verified: true,
    section_count: 1,
    section_names: ["Statistics"],
    sections: [
      {
        slug: "statistics",
        name: "Statistics",
        question_count: 100,
        duration_minutes: 120,
        duration_seconds: 7200,
        marks_per_question: 2,
        negative_marks: 0.5,
        total_marks: 200,
        qualifying_only: false,
      },
    ],
  };

  const prepared = prepareTestWithBlueprint(
    adminCustomPaper,
    [tier2Blueprint],
    "ssc-cgl-mains",
  );
  assert.equal(prepared.blueprint, null);
  assert.equal(prepared.resolutionIssue, null);
  const runtime = getTestRuntimeConfig(prepared.test);
  assert.equal(runtime.totalQuestions, 100);
  assert.equal(runtime.scorePerCorrect, 2);
  assert.equal(runtime.negativeMarks, 0.5);
  assert.equal(runtime.sections[0]?.name, "Statistics");
  assert.equal(runtime.sections[0]?.durationSeconds, 7200);
});
