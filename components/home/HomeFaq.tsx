"use client";

import { useState } from "react";
import Link from "@/components/MotionLink";
import ScrollReveal from "@/components/motion/ScrollReveal";

const faqItems = [
  {
    question: "HOW CAN I START A MOCK TEST?",
    answer: (
      <>
        Open the{" "}
        <Link
          href="/exams"
          className="font-semibold text-cyan-200 underline decoration-cyan-300/30 underline-offset-4 hover:text-cyan-100"
        >
          exam catalogue
        </Link>
        , choose an exam and practice category, then select a published test.
        Review its instructions before starting. Some tests may require sign-in
        or Premium access.
      </>
    ),
  },
  {
    question: "ARE FREE MOCK TESTS AVAILABLE?",
    answer:
      "Yes. Published tests marked FREE in the exam catalogue are available without Premium access. Availability depends on the tests published for each exam and category.",
  },
  {
    question: "WHAT ARE PREVIOUS YEAR QUESTIONS?",
    answer:
      "Previous Year Questions (PYQs) are questions from earlier exam papers. Practising them can help you become familiar with question styles and the topics covered in past exams.",
  },
  {
    question: "WHAT IS INCLUDED IN PREMIUM?",
    answer: (
      <>
        Premium plans list mock test series, General Mock Tests, Previous Year
        Questions, Most Expected Tests, Performance Analysis, and dashboard
        access. The number of device logins and test-series coverage varies by
        plan.{" "}
        <Link
          href="/subscription"
          className="font-semibold text-cyan-200 underline decoration-cyan-300/30 underline-offset-4 hover:text-cyan-100"
        >
          View current plan details
        </Link>
        .
      </>
    ),
  },
  {
    question: "HOW CAN I CHECK MY PERFORMANCE?",
    answer: (
      <>
        After submitting a test, review your score and accuracy on its result
        page. Sign in and open your profile to see your completed-test history
        and performance snapshot.
      </>
    ),
  },
  {
    question: "CAN I SAVE QUESTIONS FOR LATER?",
    answer: (
      <>
        Yes. While taking a mock test, use the Save question control. Sign in
        and open your profile to revisit saved questions.
      </>
    ),
  },
];

export default function HomeFaq() {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section
      aria-labelledby="home-faq-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-4xl">
        <div className="mx-auto mb-10 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            QUICK ANSWERS
          </p>
          <h2
            id="home-faq-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            FREQUENTLY ASKED QUESTIONS
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            Have questions? Find quick answers about using Govt Mock Test.
          </p>
        </div>

        <div className="space-y-3">
          {faqItems.map((item, index) => {
            const isOpen = openIndex === index;
            const answerId = `home-faq-answer-${index + 1}`;

            return (
              <article
                key={item.question}
                className="overflow-hidden rounded-2xl border border-white/[0.09] bg-slate-950/55 shadow-[0_16px_40px_rgba(2,6,23,0.22)]"
              >
                <h3>
                  <button
                    type="button"
                    id={`home-faq-question-${index + 1}`}
                    aria-expanded={isOpen}
                    aria-controls={answerId}
                    onClick={() =>
                      setOpenIndex((current) =>
                        current === index ? null : index,
                      )
                    }
                    className="flex min-h-16 w-full items-center justify-between gap-4 px-4 py-4 text-left transition hover:bg-white/[0.025] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-cyan-300 sm:px-6"
                  >
                    <span className="text-xs font-black leading-5 tracking-[0.06em] text-white sm:text-sm">
                      {item.question}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-lg leading-none transition-transform duration-200 motion-reduce:transition-none ${
                        isOpen
                          ? "rotate-45 border-cyan-300/30 bg-cyan-300/10 text-cyan-200"
                          : "border-white/10 bg-white/[0.03] text-slate-400"
                      }`}
                    >
                      +
                    </span>
                  </button>
                </h3>
                <div
                  id={answerId}
                  role="region"
                  aria-labelledby={`home-faq-question-${index + 1}`}
                  aria-hidden={!isOpen}
                  inert={!isOpen}
                  className={`grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                    isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                  }`}
                >
                  <div className="overflow-hidden">
                    <p
                      className="border-t border-white/[0.07] px-4 py-4 text-sm leading-6 text-slate-300 sm:px-6"
                    >
                      {item.answer}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </ScrollReveal>
    </section>
  );
}
