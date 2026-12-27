import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  extractTopicCategory,
  groupTopicsByCategory,
  type TopicListItem,
} from "../lib/topic-wise-categories";
import {
  collectPaginatedTopicMappings,
  TOPIC_MAPPING_PAGE_SIZE,
} from "../lib/topic-wise-mappings";

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

function buildSample40ReasoningTopics(): TopicListItem[] {
  const verbal = [
    "Analogy",
    "Classification / Odd One Out",
    "Number Series",
    "Alphabetical / Letter Series",
    "Repeated Letter Series",
    "Coding-Decoding",
    "Mathematical Operations",
    "Missing Number",
    "Blood Relations",
    "Direction & Distance",
    "Order & Ranking",
    "Seating Arrangement",
    "Dictionary Order of Words",
    "Logical Sequence of Words",
    "Word Formation",
    "Alphabet Test",
    "Arithmetical Reasoning",
    "Calendar",
    "Clock",
    "Inequality",
    "Basic Puzzles",
    "Word Matrix",
  ];
  const logical = [
    "Syllogism",
    "Venn Diagrams",
    "Statement & Conclusion",
    "Statement & Assumption",
    "Statement & Arguments",
    "Statement & Course of Action",
    "Cause & Effect",
    "Assertion & Reason",
  ];
  const nonVerbal = [
    "Mirror Image",
    "Water Image",
    "Paper Folding & Cutting",
    "Embedded Figures",
    "Figure Series",
    "Figure Analogy",
    "Figure Classification",
    "Figure Completion",
    "Figure Counting",
    "Dice & Cube",
  ];

  const all = [
    ...verbal.map((name) => ({ name, category: "Verbal Reasoning" })),
    ...logical.map((name) => ({ name, category: "Logical / Analytical Reasoning" })),
    ...nonVerbal.map((name) => ({ name, category: "Non-Verbal Reasoning" })),
  ];

  return all.map((entry, index) => ({
    id: index + 7,
    name: entry.name,
    slug: entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    description: `Category: ${entry.category}`,
    display_order: index + 1,
    questionCount: 0,
  }));
}

test("groupTopicsByCategory splits 40 General Intelligence & Reasoning topics into A (22), B (8), and C (10)", () => {
  assert.equal(extractTopicCategory("Category: Verbal Reasoning"), "Verbal Reasoning");
  assert.equal(extractTopicCategory("Percentages and speed"), null);

  const topics = buildSample40ReasoningTopics();
  const grouped = groupTopicsByCategory(topics);

  assert.equal(grouped.categorized, true);
  assert.equal(grouped.groups.length, 3);
  assert.deepEqual(
    grouped.groups.map((g) => ({
      letter: g.letter,
      title: g.title,
      count: g.topics.length,
    })),
    [
      { letter: "A", title: "Verbal Reasoning", count: 22 },
      { letter: "B", title: "Logical / Analytical Reasoning", count: 8 },
      { letter: "C", title: "Non-Verbal Reasoning", count: 10 },
    ],
  );

  assert.equal(grouped.groups[0].topics[0].orderNumber, 1);
  assert.equal(grouped.groups[0].topics[0].topic.name, "Analogy");
  assert.equal(grouped.groups[0].topics[0].cleanDescription, null);
  assert.equal(grouped.groups[0].topics[21].orderNumber, 22);
  assert.equal(grouped.groups[0].topics[21].topic.name, "Word Matrix");

  assert.equal(grouped.groups[1].topics[0].orderNumber, 23);
  assert.equal(grouped.groups[1].topics[0].topic.name, "Syllogism");
  assert.equal(grouped.groups[1].topics[7].orderNumber, 30);
  assert.equal(grouped.groups[1].topics[7].topic.name, "Assertion & Reason");

  assert.equal(grouped.groups[2].topics[0].orderNumber, 31);
  assert.equal(grouped.groups[2].topics[0].topic.name, "Mirror Image");
  assert.equal(grouped.groups[2].topics[9].orderNumber, 40);
  assert.equal(grouped.groups[2].topics[9].topic.name, "Dice & Cube");
});

test("groupTopicsByCategory splits pipe-delimited SSC CGL English 30 topics into 4 ordered categories", () => {
  const sampleTopics: TopicListItem[] = [
    ...Array.from({ length: 17 }, (_, index) => ({
      id: index + 1,
      name: `Grammar Topic ${index + 1}`,
      slug: `grammar-topic-${index + 1}`,
      description: "SSC CGL English | Grammar",
      display_order: index + 1,
      questionCount: 0,
    })),
    ...Array.from({ length: 3 }, (_, index) => ({
      id: 18 + index,
      name: `Question Type ${index + 1}`,
      slug: `question-type-${index + 1}`,
      description: "SSC CGL English | Grammar-Based Question Types",
      display_order: 18 + index,
      questionCount: 0,
    })),
    ...Array.from({ length: 7 }, (_, index) => ({
      id: 21 + index,
      name: `Vocabulary ${index + 1}`,
      slug: `vocabulary-${index + 1}`,
      description: "SSC CGL English | Vocabulary",
      display_order: 21 + index,
      questionCount: 0,
    })),
    ...Array.from({ length: 3 }, (_, index) => ({
      id: 28 + index,
      name: `Reading ${index + 1}`,
      slug: `reading-${index + 1}`,
      description: "SSC CGL English | Reading & Comprehension",
      display_order: 28 + index,
      questionCount: 0,
    })),
  ];

  assert.equal(extractTopicCategory("SSC CGL English | Grammar"), "Grammar");
  assert.equal(
    extractTopicCategory("SSC CGL English | Grammar-Based Question Types"),
    "Grammar-Based Question Types",
  );
  assert.equal(extractTopicCategory("SSC CGL English | Vocabulary"), "Vocabulary");
  assert.equal(
    extractTopicCategory("SSC CGL English | Reading & Comprehension"),
    "Reading & Comprehension",
  );

  const grouped = groupTopicsByCategory(sampleTopics);
  assert.equal(grouped.categorized, true);
  assert.deepEqual(
    grouped.groups.map((group) => ({
      letter: group.letter,
      title: group.title,
      count: group.topics.length,
    })),
    [
      { letter: "A", title: "Grammar", count: 17 },
      { letter: "B", title: "Grammar-Based Question Types", count: 3 },
      { letter: "C", title: "Vocabulary", count: 7 },
      { letter: "D", title: "Reading & Comprehension", count: 3 },
    ],
  );
  assert.equal(grouped.groups[0].topics[0].orderNumber, 1);
  assert.equal(grouped.groups[3].topics[2].orderNumber, 30);
});

test("collectPaginatedTopicMappings paginates past 1,000 rows so Topic 11 Order & Ranking keeps all 100 questions", async () => {
  const allRows: Array<{ topic_id: number; question_id: number }> = [];
  for (let topicOffset = 0; topicOffset < 11; topicOffset += 1) {
    const topicId = 183 + topicOffset;
    for (let qOffset = 0; qOffset < 100; qOffset += 1) {
      allRows.push({
        topic_id: topicId,
        question_id: topicOffset * 100 + qOffset + 1,
      });
    }
  }

  let rangeCalls = 0;
  const mappings = await collectPaginatedTopicMappings(
    Array.from({ length: 11 }, (_, i) => 183 + i),
    async (idChunk, from, to) => {
      rangeCalls += 1;
      const idSet = new Set(idChunk);
      const filtered = allRows.filter((row) => idSet.has(row.topic_id));
      return {
        data: filtered.slice(from, to + 1),
        error: null,
      };
    },
    TOPIC_MAPPING_PAGE_SIZE,
  );

  assert.equal(rangeCalls, 2);
  assert.equal(mappings.length, 1100);
  const topic11Count = mappings.filter((row) => row.topic_id === 193).length;
  assert.equal(topic11Count, 100);

  const topicWiseSource = readRepoFile("lib/topic-wise.ts");
  const routeSource = readRepoFile("lib/topic-wise-practice-route.ts");
  const generatorSource = readRepoFile("lib/custom-papers/generator.ts");
  assert.match(topicWiseSource, /collectPaginatedTopicMappings/);
  assert.match(routeSource, /fetchQuestionTopicMappings/);
  assert.match(generatorSource, /fetchQuestionTopicMappings/);
});

test("groupTopicsByCategory keeps non-categorized subjects ungrouped and preserves descriptions", () => {
  const quantTopics: TopicListItem[] = [
    {
      id: 1,
      name: "Percentage & Arithmetic",
      slug: "percentage-arithmetic",
      description: "Percentages, speed, and basic calculations",
      display_order: 1,
      questionCount: 42,
    },
  ];
  const grouped = groupTopicsByCategory(quantTopics);
  assert.equal(grouped.categorized, false);
  assert.equal(grouped.groups.length, 1);
  assert.equal(
    grouped.groups[0].topics[0].cleanDescription,
    "Percentages, speed, and basic calculations",
  );
});

test("TopicWiseExplorer and CustomPaperBuilder expose all primary topics including empty ones cleanly", () => {
  const explorerSource = readRepoFile("components/topic-wise/TopicWiseExplorer.tsx");
  const apiSource = readRepoFile("lib/topic-wise-practice-route.ts");
  const generatorSource = readRepoFile("lib/custom-papers/generator.ts");

  assert.match(explorerSource, /groupTopicsByCategory/);
  assert.match(explorerSource, /data-topic-category-list/);
  assert.match(explorerSource, /Questions will be added soon/);
  assert.match(explorerSource, /Questions coming soon/);
  assert.match(apiSource, /topicCountBySubject/);
  assert.match(apiSource, /questionCount/);
  assert.match(generatorSource, /isPrimaryExamTopic/);
  assert.match(generatorSource, /hasQuestions:\s*activeTopicIds\.has/);
});
