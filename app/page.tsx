import Link from "@/components/MotionLink";
import ExamCatalog from "@/components/ExamCatalog";
import HomeRoutePrefetch from "@/components/home/HomeRoutePrefetch";
import HomeMotionEffects from "@/components/home/HomeMotionEffects";
import HomePremiumStatus from "@/components/home/HomePremiumStatus";
import PlayTogetherPromoCard from "@/components/play-together/PlayTogetherPromoCard";
import HomeSupportLauncher from "@/components/home/HomeSupportLauncher";
import HomeFaq from "@/components/home/HomeFaq";
import ScrollReveal from "@/components/motion/ScrollReveal";
import {
  HomePaceSection,
  HomePerformanceSection,
  HomePurposeSection,
  HomeToolkitSection,
  HomeWeeklyRoutineSection,
} from "@/components/home/HomeExpansionSections";

const mockStates = [
  {
    label: "LIVE MOCK TEST",
    title: "SSC CGL • MOCK 04",
    badge: "● LIVE",
    question:
      "If a number is increased by 20% and then decreased by 20%, what is the overall change?",
    options: ["4% decrease", "No change", "4% increase", "2% decrease"],
    selected: 0,
    progress: 37,
    timer: "00:47",
    status: "QUESTION MODE",
  },
  {
    label: "SMART PRACTICE",
    title: "SSC CGL • PRACTICE",
    badge: "● ACTIVE",
    question:
      "A candidate attempts 80 questions and gets 64 correct. What is the accuracy percentage?",
    options: ["70%", "75%", "80%", "85%"],
    selected: 2,
    progress: 58,
    timer: "01:12",
    status: "ANSWER LOCKED",
  },
  {
    label: "RESULT ANALYSIS",
    title: "SSC CGL • PERFORMANCE",
    badge: "● COMPLETE",
    question:
      "Your latest attempt has been analyzed. Here is a quick snapshot of your performance.",
    options: [
      "Accuracy 87%",
      "Strong: Reasoning",
      "Improve: Quant",
      "Next goal: 90%+",
    ],
    selected: 0,
    progress: 87,
    timer: "DONE",
    status: "ANALYSIS READY",
  },
];

function MockTestPreview() {
  const options = [
    { label: "A", value: "3" },
    { label: "B", value: "5", selected: true },
    { label: "C", value: "7" },
    { label: "D", value: "9" },
  ];

  return (
    <div className="relative isolate flex h-full min-h-[300px] w-full items-center justify-center overflow-hidden px-3 py-4 sm:px-5">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[8%] top-[15%] h-40 w-40 rounded-full bg-cyan-400/10 blur-3xl"
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[8%] right-[8%] h-44 w-44 rounded-full bg-violet-500/10 blur-3xl"
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[4%] top-[18%] h-20 w-20 rotate-[-17deg] rounded-[22px] border border-cyan-200/20 bg-cyan-300/[0.06] backdrop-blur-md sm:h-24 sm:w-24"
      />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[15%] right-[5%] h-24 w-16 rotate-[14deg] rounded-[22px] border border-violet-200/20 bg-violet-300/[0.06] backdrop-blur-md sm:h-28 sm:w-20"
      />

      <div className="absolute right-3 top-2 z-20 flex items-center gap-2 rounded-full border border-cyan-300/20 bg-slate-950/80 px-3 py-2 text-[9px] font-bold tracking-[0.15em] text-cyan-200 shadow-lg backdrop-blur-xl sm:right-5 sm:top-4">
        <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_10px_rgba(103,232,249,0.8)]" />
        INTERFACE PREVIEW
      </div>

      <div className="relative z-10 my-5 w-full max-w-[510px] -rotate-[1deg] rounded-[22px] border border-white/15 bg-[#091225]/95 p-3 shadow-[0_25px_65px_rgba(0,0,0,0.45),0_0_35px_rgba(34,211,238,0.08)] backdrop-blur-2xl transition-transform duration-500 hover:rotate-0 sm:p-4">
        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-300/25 bg-cyan-400/10 text-sm font-black text-cyan-200">
              G
            </div>

            <div className="min-w-0">
              <p className="truncate text-[10px] font-extrabold tracking-wider text-white">
                GOVT MOCK TEST
              </p>
              <p className="mt-0.5 text-[9px] text-slate-400">
                SSC CGL • PRACTICE
              </p>
            </div>
          </div>

          <div className="shrink-0 rounded-lg border border-violet-300/20 bg-violet-400/10 px-2.5 py-1.5 text-right">
            <p className="text-[8px] font-bold tracking-widest text-violet-200">
              TIME LEFT
            </p>
            <p className="text-xs font-bold tabular-nums text-white">
              01:42:16
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full border border-cyan-300/20 bg-cyan-400/10 px-2.5 py-1.5 text-[8px] font-bold tracking-wider text-cyan-200">
            QUANTITATIVE APTITUDE
          </span>

          <span className="text-[9px] font-semibold text-slate-400">
            QUESTION 18 / 50
          </span>
        </div>

        <div className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.035] px-3 py-3">
          <p className="mb-1 text-[8px] font-bold tracking-widest text-slate-500">
            QUESTION 18
          </p>

          <p className="text-xs font-semibold leading-relaxed text-white sm:text-sm">
            If 3x + 7 = 22, what is the value of x?
          </p>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          {options.map((option) => (
            <div
              key={option.label}
              className={`flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2.5 text-xs transition-colors sm:px-3 ${
                option.selected
                  ? "border-cyan-300/50 bg-cyan-400/10 text-cyan-100 shadow-[inset_0_0_18px_rgba(34,211,238,0.07)]"
                  : "border-white/10 bg-white/[0.035] text-slate-300"
              }`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-[9px] font-bold">
                {option.label}
              </span>

              <span className="font-semibold">{option.value}</span>

              {option.selected && (
                <span className="ml-auto text-[8px] font-bold text-cyan-300">
                  SELECTED
                </span>
              )}
            </div>
          ))}
        </div>

        <div className="mt-4 border-t border-white/10 pt-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[8px] font-bold tracking-widest text-slate-400">
              TEST PROGRESS
            </span>

            <span className="text-[9px] font-bold text-cyan-200">
              36% COMPLETE
            </span>
          </div>

          <div
            className="h-1.5 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-label="Mock test preview progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={36}
          >
            <div className="h-full w-[36%] rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-violet-400" />
          </div>

          <div className="mt-2 flex items-center justify-between text-[8px] font-semibold tracking-wider text-slate-500">
            <span>18 OF 50 QUESTIONS</span>
            <span>PREVIEW ONLY</span>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-4 left-4 z-20 hidden rounded-full border border-white/10 bg-slate-950/70 px-3 py-2 text-[8px] font-bold tracking-widest text-slate-400 backdrop-blur-xl sm:block">
        BUILT FOR FOCUSED PREPARATION
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <main
      data-performance="home"
      className="relative min-h-screen overflow-x-hidden bg-[#020617] text-white selection:bg-cyan-400 selection:text-slate-950"
    >
      <HomeRoutePrefetch />
      <HomeMotionEffects />

      <div className="pointer-events-none fixed inset-0 z-0 opacity-[0.18]">
        <div
          data-home-parallax="grid"
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(rgba(56,189,248,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.12) 1px, transparent 1px)",
            backgroundSize: "72px 72px",
            transform: "perspective(900px) rotateX(62deg) scale(1.25)",
            transformOrigin: "center top",
          }}
        />
      </div>

      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(38rem 26rem at 18% 18%, rgba(6,182,212,0.11), transparent 72%), radial-gradient(34rem 24rem at 86% 24%, rgba(139,92,246,0.11), transparent 72%), radial-gradient(42rem 28rem at 45% 88%, rgba(59,130,246,0.09), transparent 74%)",
          }}
        />
      </div>

      <section className="relative z-10 px-4 pb-8 pt-8 sm:px-8 sm:pt-10">
        <div className="mx-auto max-w-7xl">
          <div data-home-parallax="hero">
            <div data-home-entrance>
              <div
                data-home-hero-badge
                className="mb-5 inline-flex items-center gap-3 rounded-full border border-cyan-400/25 bg-slate-950/60 px-4 py-2 text-[10px] font-bold tracking-[0.26em] text-cyan-200 shadow-[0_0_30px_rgba(34,211,238,0.12)] backdrop-blur-xl"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-300 shadow-[0_0_15px_#22d3ee]" />
                SELECT YOUR EXAM
              </div>
              <h1 className="max-w-5xl text-4xl font-black leading-[0.81] tracking-[-0.1em] text-white sm:text-5xl md:text-6xl lg:text-[5.2rem] xl:text-[6.1rem]">
                CHOOSE YOUR
                <span className="mt-1 inline-flex max-w-full items-center overflow-visible rounded-2xl border border-cyan-400/15 bg-slate-900/50 py-2 pl-2.5 pr-[39px] shadow-[0_0_25px_rgba(34,211,238,0.12)] backdrop-blur-sm sm:py-3 sm:pl-3.5 sm:pr-[43px]">
                  <span className="-mr-[0.275em] inline-block whitespace-nowrap tracking-[-0.075em] bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400 bg-clip-text text-transparent shadow-[0_0_40px_rgba(34,211,238,0.16)]">
                    BATTLEFIELD
                  </span>
                </span>
              </h1>

              <p className="mt-4 max-w-2xl text-sm leading-6 text-white/60 sm:text-base">
                Pick the exam that matters most and move into a sharper, more
                focused prep system built for real competitive performance.
              </p>
            </div>
          </div>

          <div
            data-home-card-container
            className="mt-6 rounded-[30px] border border-white/10 bg-white/[0.025] p-4 shadow-[0_25px_70px_rgba(15,23,42,0.5)] backdrop-blur-xl sm:p-6"
          >
            <HomePremiumStatus />
            <PlayTogetherPromoCard variant="home" />
            <ExamCatalog />
          </div>
        </div>
      </section>

      <HomeToolkitSection />

      <section className="relative z-10 px-5 py-20 sm:px-8 lg:py-28">
        <ScrollReveal className="mx-auto max-w-7xl">
          <div className="grid items-center gap-10 lg:grid-cols-[1.12fr_0.88fr]">
            <div className="relative min-h-[510px] overflow-hidden rounded-[34px] border border-white/10 bg-[radial-gradient(circle_at_30%_20%,rgba(34,211,238,0.22),transparent_25%),radial-gradient(circle_at_70%_30%,rgba(168,85,247,0.22),transparent_24%),linear-gradient(135deg,rgba(15,23,42,0.96),rgba(15,23,42,0.7))] p-6 shadow-[0_30px_80px_rgba(2,6,23,0.65)]">
              <div className="absolute inset-x-8 bottom-8 top-10 overflow-hidden rounded-[30px] border border-white/10 bg-slate-950/50 backdrop-blur-xl">
                <MockTestPreview />
              </div>
            </div>

            <div>
              <div className="mb-5 text-[10px] font-bold tracking-[0.26em] text-cyan-300">
                TRAIN WITH PURPOSE
              </div>
              <h2 className="text-4xl font-black leading-[0.95] tracking-[-0.06em] text-white sm:text-5xl lg:text-6xl">
                FOCUSED
                <span className="block bg-gradient-to-r from-cyan-300 via-blue-400 to-violet-400 bg-clip-text text-transparent">
                  PREPARATION
                </span>
                FOR REAL EXAMS.
              </h2>
              <p className="mt-5 max-w-xl text-base leading-7 text-white/55">
                Serious candidates do not chase quantity. They build a
                repeatable system that sharpens accuracy, reduces hesitation,
                and improves exam-day confidence.
              </p>
              <div className="mt-8 flex flex-wrap gap-4">
                <Link
                  href="/exams"
                  className="group inline-flex items-center gap-3 rounded-full border border-cyan-400/20 bg-cyan-400/10 px-5 py-3 text-sm font-semibold text-cyan-100 transition hover:-translate-y-0.5 hover:border-cyan-300/35 hover:bg-cyan-400/15"
                >
                  Explore exams
                  <span className="transition group-hover:translate-x-1">
                    →
                  </span>
                </Link>
                <a
                  href="#practice-flow"
                  className="rounded-full border border-white/10 bg-white/[0.03] px-5 py-3 text-sm font-semibold text-white/80 transition hover:border-violet-400/30 hover:bg-violet-400/10"
                >
                  See practice flow
                </a>
              </div>
            </div>
          </div>
        </ScrollReveal>
      </section>

      <section
        id="practice-flow"
        className="relative z-10 scroll-mt-24 px-5 py-20 sm:px-8 lg:py-28"
      >
        <ScrollReveal className="mx-auto max-w-7xl">
          <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <div className="mb-5 text-[10px] font-bold tracking-[0.26em] text-cyan-300">
                INTENTIONAL FLOW
              </div>
              <h2 className="text-4xl font-black leading-[0.95] tracking-[-0.06em] text-white sm:text-5xl lg:text-6xl">
                PREPARE.
                <span className="block text-white/80">PRACTICE.</span>
                <span className="block bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">
                  ANALYZE.
                </span>
              </h2>
              <p className="mt-5 max-w-xl text-base leading-7 text-white/55">
                Every stage is built to push candidates from concept to
                execution — with clarity, speed, and measurable improvement in
                each session.
              </p>
            </div>

            <div className="relative overflow-hidden rounded-[34px] border border-white/10 bg-slate-950/70 p-6 shadow-[0_30px_80px_rgba(2,6,23,0.6)]">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_10%,rgba(168,85,247,0.14),transparent_18%),radial-gradient(circle_at_10%_80%,rgba(34,211,238,0.12),transparent_16%)]" />
              <div className="relative space-y-5">
                {[
                  {
                    label: "01 PREPARE",
                    text: "Choose your target and anchor your study plan around the actual exam ecosystem.",
                  },
                  {
                    label: "02 PRACTICE",
                    text: "Work through exam-like questions and sharpen decisions under pressure.",
                  },
                  {
                    label: "03 ANALYZE",
                    text: "Review patterns, improve weaker areas, and build consistency over time.",
                  },
                ].map((item, index) => (
                  <div
                    key={item.label}
                    className="flex gap-4 rounded-[24px] border border-white/8 bg-white/[0.02] p-4"
                  >
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-cyan-400/25 bg-cyan-400/10 text-[10px] font-black tracking-[0.18em] text-cyan-200">
                      {index + 1}
                    </div>
                    <div>
                      <div className="text-[10px] font-bold tracking-[0.22em] text-cyan-300">
                        {item.label}
                      </div>
                      <p className="mt-2 text-sm leading-6 text-white/55">
                        {item.text}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </ScrollReveal>
      </section>

      <HomePurposeSection />

      <section className="relative z-10 px-5 py-20 sm:px-8 lg:py-28">
        <ScrollReveal className="mx-auto max-w-7xl">
          <div className="mb-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
                REAL-EXAM EXPERIENCE
              </div>
              <h2 className="mt-3 text-4xl font-black tracking-[-0.06em] text-white sm:text-5xl lg:text-6xl">
                BUILT FOR THE{" "}
                <span className="bg-gradient-to-r from-cyan-300 to-violet-400 bg-clip-text text-transparent">
                  REAL TEST.
                </span>
              </h2>
            </div>
            <p className="max-w-xl text-base leading-7 text-white/55">
              The experience is shaped to feel close to the real exam
              environment — structured, focused, and performance-driven.
            </p>
          </div>

          <div className="grid gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:items-center">
            <div className="overflow-hidden rounded-[32px] border border-cyan-400/20 bg-slate-950/80 p-4 shadow-[0_32px_90px_rgba(15,23,42,0.7)] backdrop-blur-xl sm:p-6">
              <div className="flex items-center justify-between border-b border-white/8 pb-4">
                <div>
                  <div className="text-[10px] font-bold tracking-[0.22em] text-cyan-300">
                    LIVE MOCK TEST
                  </div>
                  <div className="mt-2 text-lg font-bold text-white">
                    SSC CGL • MOCK 04
                  </div>
                </div>
                <div className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[9px] font-bold tracking-[0.18em] text-emerald-300">
                  LIVE
                </div>
              </div>

              <div className="mt-5 rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                <div className="mb-4 flex items-center justify-between text-[10px] font-bold tracking-[0.16em] text-white/45">
                  <span>QUESTION MODE</span>
                  <span>00:47</span>
                </div>
                <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/5">
                  <div className="h-full w-[37%] rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-violet-500" />
                </div>
                <p className="text-sm leading-6 text-cyan-100 sm:text-base">
                  If a number is increased by 20% and then decreased by 20%,
                  what is the overall change?
                </p>
                <div className="mt-5 space-y-2">
                  {mockStates[0].options.map((option, index) => (
                    <div
                      key={option}
                      className={`flex items-center gap-3 rounded-2xl border px-3 py-2.5 text-sm ${index === 0 ? "border-cyan-400/30 bg-cyan-400/10 text-cyan-100" : "border-white/8 bg-white/[0.02] text-white/70"}`}
                    >
                      <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/10 text-[10px] font-black text-white/70">
                        {String.fromCharCode(65 + index)}
                      </span>
                      {option}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              {[
                [
                  "EXAM-FOCUSED",
                  "Every workflow is built to match the demands of competitive exam interaction and revision.",
                ],
                [
                  "FREQUENT REPETITION",
                  "Repeat, review, and sharpen weak areas through structured, realistic practice loops.",
                ],
                [
                  "CLEAR FEEDBACK",
                  "Understand misconceptions quickly and convert them into stronger exam-day performance.",
                ],
              ].map(([title, text]) => (
                <div
                  key={title}
                  className="rounded-[28px] border border-white/10 bg-white/[0.03] p-5 shadow-[0_22px_55px_rgba(15,23,42,0.35)]"
                >
                  <div className="mb-2 text-[10px] font-bold tracking-[0.22em] text-cyan-300">
                    FEATURE
                  </div>
                  <h3 className="text-2xl font-black tracking-[-0.04em] text-white">
                    {title}
                  </h3>
                  <p className="mt-3 text-sm leading-6 text-white/55">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </ScrollReveal>
      </section>

      <HomePerformanceSection />
      <HomePaceSection />

      <section className="relative z-10 px-5 py-20 sm:px-8 lg:py-28">
        <ScrollReveal className="mx-auto max-w-5xl text-center">
          <div className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            THE PHILOSOPHY
          </div>
          <h2 className="mt-6 text-4xl font-black leading-[0.9] tracking-[-0.06em] text-white sm:text-5xl lg:text-[5.3rem]">
            PREPARATION IS NOT ABOUT
            <span className="block bg-gradient-to-r from-cyan-300 via-blue-400 to-violet-400 bg-clip-text text-transparent">
              DOING MORE.
            </span>
            IT&apos;S ABOUT
            <span className="mt-2 block text-white">TRAINING BETTER.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-7 text-white/55">
            Serious preparation is not a noisy volume game. It is a precise
            system of focus, repetition, and informed correction.
          </p>
        </ScrollReveal>
      </section>

      <HomeWeeklyRoutineSection />
      <HomeFaq />

      <section className="relative z-10 px-5 pb-24 pt-4 sm:px-8">
        <ScrollReveal className="relative mx-auto max-w-6xl overflow-hidden rounded-[36px] border border-cyan-400/20 bg-[radial-gradient(circle_at_center,rgba(34,211,238,0.08),transparent_30%),linear-gradient(135deg,rgba(15,23,42,0.85),rgba(17,24,39,0.9))] p-8 shadow-[0_32px_90px_rgba(2,6,23,0.7)] sm:p-12 lg:p-16">
          <div className="absolute left-1/2 top-1/2 h-[26rem] w-[26rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-500/10 blur-[100px]" />
          <div className="relative text-center">
            <div className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
              READY?
            </div>
            <h2 className="mt-5 text-4xl font-black leading-[0.92] tracking-[-0.06em] text-white sm:text-5xl lg:text-[4.6rem]">
              READY TO CHOOSE
              <span className="block bg-gradient-to-r from-cyan-300 via-blue-400 to-violet-400 bg-clip-text text-transparent">
                YOUR BATTLEFIELD?
              </span>
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-base leading-7 text-white/55">
              Pick your exam. Start training. Keep moving forward.
            </p>
            <div className="mt-8 flex flex-col justify-center gap-4 sm:flex-row">
              <Link
                href="/exams"
                className="rounded-full border border-cyan-400/20 bg-cyan-400/10 px-7 py-4 text-sm font-bold tracking-[0.08em] text-cyan-100 transition hover:-translate-y-0.5 hover:border-cyan-300/35 hover:bg-cyan-400/15"
              >
                EXPLORE EXAMS
              </Link>
              <Link
                href="/exams/ssc-cgl"
                className="rounded-full border border-white/10 bg-white/[0.03] px-7 py-4 text-sm font-bold tracking-[0.08em] text-white/80 transition hover:-translate-y-0.5 hover:border-violet-400/30 hover:bg-violet-400/10"
              >
                START PRACTICING
              </Link>
            </div>
          </div>
        </ScrollReveal>
      </section>

      <footer className="relative z-10 border-t border-white/10 px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 text-xs text-white/35 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-400/20 bg-cyan-400/10 text-sm font-black text-cyan-300">
              G
            </div>
            <div>
              <div className="font-bold text-white">Govt Mock Test</div>
              <div className="tracking-[0.14em] text-white/35">
                EXAM PREP PORTAL
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-[10px] font-bold tracking-[0.16em] text-white/55">
            <Link href="/exams" className="transition hover:text-white">
              EXAMS
            </Link>
            <Link href="/exams/ssc-cgl" className="transition hover:text-white">
              MOCK TESTS
            </Link>
            <Link href="/login" className="transition hover:text-white">
              LOGIN
            </Link>
            <Link href="/signup" className="transition hover:text-white">
              CREATE ACCOUNT
            </Link>
            <Link href="/admin/login" className="transition text-cyan-300 hover:text-cyan-200">
              ADMIN LOGIN
            </Link>
          </div>
        </div>
      </footer>

      <HomeSupportLauncher />
    </main>
  );
}
