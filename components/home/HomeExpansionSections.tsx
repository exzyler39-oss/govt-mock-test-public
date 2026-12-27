import Link from "@/components/MotionLink";
import ScrollReveal from "@/components/motion/ScrollReveal";

type IconName =
  | "book"
  | "clipboard"
  | "target"
  | "bookmark"
  | "chart"
  | "search"
  | "check"
  | "clock"
  | "sparkles"
  | "calendar"
  | "refresh"
  | "pencil";

const iconPaths: Record<IconName, string> = {
  book: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5zM4 5.5v16M8 7h8M8 11h7",
  clipboard:
    "M9 4.5h6a2 2 0 0 1 2 2V8h2v13H5V8h2V6.5a2 2 0 0 1 2-2ZM9 8h6V6H9zM8 12h8M8 16h6",
  target:
    "M12 3v3m0 12v3M3 12h3m12 0h3m-9-5a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 3v2l1.5 1",
  bookmark: "M6 4h12v17l-6-4-6 4z",
  chart: "M4 19V5m0 14h17M8 15l4-4 3 2 5-6",
  search: "M10.8 18a7.2 7.2 0 1 0 0-14.4 7.2 7.2 0 0 0 0 14.4ZM16 16l4.5 4.5",
  check: "m5 12 4 4L19 6",
  clock: "M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  sparkles:
    "m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm7 11 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z",
  calendar:
    "M7 3v3m10-3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Zm3 7h3m-3 4h3m3-4h2",
  refresh:
    "M20 7v5h-5M4 17v-5h5m-4.1-3A8 8 0 0 1 18 6l2 2M4 16l2 2a8 8 0 0 0 13.1-3",
  pencil: "m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4zM14.8 5.7l3.5 3.5",
};

function Icon({
  name,
  className = "h-5 w-5",
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={className}
    >
      <path
        d={iconPaths[name]}
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const toolkitCards: {
  title: string;
  description: string;
  icon: IconName;
  href: string;
  accent: string;
}[] = [
  {
    title: "GENERAL MOCK TESTS",
    description:
      "Practice with exam-focused mock tests and get familiar with the test experience.",
    icon: "clipboard",
    href: "/exams",
    accent: "text-cyan-200",
  },
  {
    title: "PREVIOUS YEAR QUESTIONS",
    description:
      "Strengthen your preparation by practising previous-year questions.",
    icon: "book",
    href: "/exams",
    accent: "text-sky-200",
  },
  {
    title: "MOST EXPECTED TESTS",
    description:
      "Focus your revision with carefully organised expected-test practice.",
    icon: "target",
    href: "/exams",
    accent: "text-violet-200",
  },
  {
    title: "SAVED QUESTIONS",
    description:
      "Keep important questions saved so you can revisit them during revision.",
    icon: "bookmark",
    href: "/profile",
    accent: "text-blue-200",
  },
  {
    title: "PERFORMANCE ANALYSIS",
    description:
      "Review your test performance and understand where you can improve.",
    icon: "chart",
    href: "/profile",
    accent: "text-cyan-200",
  },
];

export function HomeToolkitSection() {
  return (
    <section
      aria-labelledby="home-toolkit-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-7xl">
        <div className="mx-auto mb-10 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            PRACTICE RESOURCES
          </p>
          <h2
            id="home-toolkit-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            YOUR COMPLETE PREPARATION TOOLKIT
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            Everything you need to prepare smarter, practice consistently, and
            understand your progress.
          </p>
        </div>

        <div className="motion-reveal-stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {toolkitCards.map((card) => (
            <Link
              key={card.title}
              href={card.href}
              className="group flex min-h-60 flex-col rounded-[26px] border border-white/10 bg-[linear-gradient(145deg,rgba(15,23,42,0.82),rgba(8,15,32,0.72))] p-5 shadow-[0_20px_55px_rgba(2,6,23,0.32)] backdrop-blur-xl transition duration-300 hover:-translate-y-1 hover:border-cyan-300/25 hover:shadow-[0_24px_60px_rgba(34,211,238,0.09)] motion-reduce:transition-none"
            >
              <span
                className={`flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-cyan-400/15 to-violet-500/15 ${card.accent}`}
              >
                <Icon name={card.icon} className="h-6 w-6" />
              </span>
              <h3 className="mt-5 text-sm font-black leading-5 tracking-[0.06em] text-white">
                {card.title}
              </h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-white/55">
                {card.description}
              </p>
              <span className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-cyan-200 transition group-hover:gap-3">
                Explore
                <span aria-hidden="true">→</span>
              </span>
            </Link>
          ))}
        </div>
      </ScrollReveal>
    </section>
  );
}

const journeySteps: {
  title: string;
  description: string;
  icon: IconName;
}[] = [
  {
    title: "CHOOSE YOUR TEST",
    description: "Select the exam and practice category you want to prepare for.",
    icon: "search",
  },
  {
    title: "READ INSTRUCTIONS",
    description: "Understand the test rules, duration, and marking scheme before starting.",
    icon: "book",
  },
  {
    title: "ATTEMPT QUESTIONS",
    description: "Work through the questions and manage your time.",
    icon: "pencil",
  },
  {
    title: "SUBMIT YOUR TEST",
    description: "Complete your attempt and submit it for evaluation.",
    icon: "check",
  },
  {
    title: "REVIEW YOUR RESULT",
    description: "Understand your score and review your performance.",
    icon: "chart",
  },
];

export function HomePurposeSection() {
  return (
    <section
      aria-labelledby="home-purpose-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-7xl">
        <div className="mx-auto mb-12 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            FROM SELECTION TO REVIEW
          </p>
          <h2
            id="home-purpose-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            EVERY TEST HAS A PURPOSE
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            From choosing your exam to reviewing your result, make every
            practice session count.
          </p>
        </div>

        <div className="relative">
          <div
            aria-hidden="true"
            className="absolute bottom-7 left-6 top-7 w-px bg-gradient-to-b from-cyan-400/50 via-blue-400/35 to-violet-400/50 md:bottom-auto md:left-[10%] md:right-[10%] md:top-7 md:h-px md:w-auto md:bg-gradient-to-r"
          />
          <ol className="motion-reveal-stagger relative grid gap-5 md:grid-cols-5 md:gap-3">
            {journeySteps.map((step, index) => (
              <li
                key={step.title}
                className="relative grid grid-cols-[48px_minmax(0,1fr)] items-start gap-4 md:flex md:flex-col md:items-center md:text-center"
              >
                <span className="relative z-10 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-300/25 bg-[#071226] text-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.1)]">
                  <Icon name={step.icon} />
                </span>
                <div className="min-h-36 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 backdrop-blur-xl md:mt-4 md:w-full md:p-5">
                  <p className="text-[10px] font-black tracking-[0.2em] text-cyan-300">
                    STEP {String(index + 1).padStart(2, "0")}
                  </p>
                  <h3 className="mt-2 text-sm font-black leading-5 text-white">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-xs leading-5 text-white/55 sm:text-sm">
                    {step.description}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </ScrollReveal>
    </section>
  );
}

const sampleMetrics = [
  { label: "Total Score", value: "72 / 100", icon: "target" as const },
  { label: "Accuracy", value: "84%", icon: "chart" as const },
  { label: "Correct Answers", value: "42", icon: "check" as const },
  { label: "Incorrect Answers", value: "8", icon: "refresh" as const },
  { label: "Time Taken", value: "46m 12s", icon: "clock" as const },
];

const sampleSections = [
  { label: "Reasoning", score: 78 },
  { label: "Quantitative Aptitude", score: 64 },
  { label: "English", score: 86 },
];

export function HomePerformanceSection() {
  return (
    <section
      aria-labelledby="home-performance-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-7xl">
        <div className="mx-auto mb-10 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            SEE THE BIGGER PICTURE
          </p>
          <h2
            id="home-performance-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            YOUR PERFORMANCE, MADE CLEAR
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            Go beyond simply completing a test. Understand your performance and
            identify opportunities to improve.
          </p>
        </div>

        <div className="relative overflow-hidden rounded-[30px] border border-cyan-300/15 bg-slate-950/75 p-4 shadow-[0_30px_90px_rgba(2,6,23,0.6)] backdrop-blur-xl sm:p-7 lg:p-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-violet-500/10 blur-[100px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-28 -left-20 h-72 w-72 rounded-full bg-cyan-400/10 blur-[100px]"
          />
          <div className="relative">
            <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[10px] font-bold tracking-[0.2em] text-cyan-300">
                  DEMONSTRATION ONLY
                </p>
                <h3 className="mt-1 text-lg font-black text-white sm:text-xl">
                  SAMPLE PERFORMANCE PREVIEW
                </h3>
              </div>
              <span className="inline-flex w-fit items-center gap-2 rounded-full border border-violet-300/20 bg-violet-300/[0.07] px-3 py-1.5 text-[10px] font-bold tracking-[0.12em] text-violet-200">
                <Icon name="sparkles" className="h-4 w-4" />
                FICTIONAL SAMPLE VALUES
              </span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {sampleMetrics.map((metric, index) => (
                <div
                  key={metric.label}
                  className={`rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 ${
                    index === 4 ? "col-span-2 sm:col-span-1" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-semibold leading-4 text-slate-400 sm:text-xs">
                      {metric.label}
                    </p>
                    <Icon
                      name={metric.icon}
                      className="h-4 w-4 shrink-0 text-cyan-300/80"
                    />
                  </div>
                  <p className="mt-3 text-xl font-black tracking-tight text-white sm:text-2xl">
                    {metric.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-[0.85fr_1.15fr]">
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                <h4 className="text-sm font-bold text-white">
                  Sample accuracy
                </h4>
                <div className="mt-5 flex items-center gap-5">
                  <div
                    className="relative grid h-28 w-28 shrink-0 place-items-center rounded-full"
                    style={{
                      background:
                        "conic-gradient(from -90deg, #22d3ee 0 84%, rgba(255,255,255,.08) 84% 100%)",
                    }}
                    role="img"
                    aria-label="Sample accuracy: 84 percent"
                  >
                    <div className="grid h-20 w-20 place-items-center rounded-full bg-slate-950 text-center">
                      <span>
                        <strong className="block text-2xl font-black text-white">
                          84%
                        </strong>
                        <span className="text-[9px] font-bold tracking-wider text-slate-500">
                          ACCURACY
                        </span>
                      </span>
                    </div>
                  </div>
                  <p className="text-xs leading-5 text-slate-400">
                    An example visual showing how an attempt summary can make
                    accuracy easy to scan.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-white">
                    Section-wise performance
                  </h4>
                  <span className="text-[9px] font-bold tracking-[0.14em] text-slate-500">
                    SAMPLE VALUES
                  </span>
                </div>
                <div className="mt-5 space-y-4">
                  {sampleSections.map((section) => (
                    <div key={section.label}>
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
                        <span className="text-slate-300">{section.label}</span>
                        <span className="font-bold tabular-nums text-cyan-200">
                          {section.score}%
                        </span>
                      </div>
                      <div
                        className="h-2 overflow-hidden rounded-full bg-white/[0.07]"
                        role="img"
                        aria-label={`Sample ${section.label} score: ${section.score} percent`}
                      >
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-blue-400 to-violet-400"
                          style={{ width: `${section.score}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-5 rounded-xl border border-cyan-300/10 bg-cyan-300/[0.04] p-3 text-xs leading-5 text-slate-300">
                  <span className="font-bold text-cyan-200">SAMPLE SUMMARY</span>
                  {" — "}Use section comparisons to choose a revision focus,
                  then practise again.
                </p>
              </div>
            </div>
          </div>
        </div>
      </ScrollReveal>
    </section>
  );
}

const paceStages: {
  title: string;
  description: string;
  icon: IconName;
  tone: string;
}[] = [
  {
    title: "JUST STARTING",
    description:
      "Begin with the fundamentals, explore your exam, and become familiar with the test experience.",
    icon: "book",
    tone: "from-cyan-400/15 to-sky-500/[0.03]",
  },
  {
    title: "BUILDING MOMENTUM",
    description:
      "Practise regularly, review mistakes, and develop consistency through structured preparation.",
    icon: "refresh",
    tone: "from-blue-400/15 to-violet-500/[0.03]",
  },
  {
    title: "EXAM READY",
    description:
      "Focus on revision, timed practice, and understanding your performance.",
    icon: "target",
    tone: "from-violet-400/15 to-cyan-500/[0.03]",
  },
];

export function HomePaceSection() {
  return (
    <section
      aria-labelledby="home-pace-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-7xl">
        <div className="mx-auto mb-10 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            YOUR JOURNEY, YOUR RHYTHM
          </p>
          <h2
            id="home-pace-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            PREPARE AT YOUR OWN PACE
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            Every preparation journey is different. Build your practice routine
            around your current goals.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {paceStages.map((stage, index) => (
            <article
              key={stage.title}
              className="group relative overflow-hidden rounded-[28px] border border-white/10 bg-slate-950/60 p-6 shadow-[0_22px_60px_rgba(2,6,23,0.35)] transition duration-300 hover:-translate-y-1 hover:border-cyan-300/20 motion-reduce:transition-none sm:p-7"
            >
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${stage.tone} opacity-80`}
              />
              <div className="relative">
                <div className="flex items-center justify-between">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-cyan-200 transition group-hover:scale-105 motion-reduce:transition-none">
                    <Icon name={stage.icon} className="h-6 w-6" />
                  </span>
                  <span className="text-xs font-black tracking-[0.2em] text-white/30">
                    0{index + 1}
                  </span>
                </div>
                <h3 className="mt-7 text-xl font-black tracking-[-0.03em] text-white">
                  {stage.title}
                </h3>
                <p className="mt-3 text-sm leading-6 text-white/60">
                  {stage.description}
                </p>
                <p className="mt-6 border-t border-white/[0.08] pt-4 text-[10px] font-bold tracking-[0.15em] text-slate-500">
                  INFORMATIONAL PREPARATION STAGE
                </p>
              </div>
            </article>
          ))}
        </div>
      </ScrollReveal>
    </section>
  );
}

const weeklyRoutine: {
  day: string;
  activity: string;
  icon: IconName;
}[] = [
  { day: "MONDAY", activity: "Mock Test", icon: "clipboard" },
  { day: "TUESDAY", activity: "Review Mistakes", icon: "search" },
  { day: "WEDNESDAY", activity: "PYQ Practice", icon: "book" },
  { day: "THURSDAY", activity: "Weak Topic Revision", icon: "pencil" },
  { day: "FRIDAY", activity: "Mock Test", icon: "clipboard" },
  { day: "SATURDAY", activity: "Performance Review", icon: "chart" },
  { day: "SUNDAY", activity: "Revision and Planning", icon: "calendar" },
];

export function HomeWeeklyRoutineSection() {
  return (
    <section
      aria-labelledby="home-weekly-routine-heading"
      className="relative z-10 px-5 py-20 sm:px-8 lg:py-28"
    >
      <ScrollReveal className="mx-auto max-w-7xl">
        <div className="mx-auto mb-10 max-w-3xl text-center">
          <p className="text-[10px] font-bold tracking-[0.26em] text-cyan-300">
            PRACTICE, REVIEW, REPEAT
          </p>
          <h2
            id="home-weekly-routine-heading"
            className="mt-3 text-3xl font-black tracking-[-0.06em] text-white sm:text-5xl"
          >
            A SMARTER WAY TO PREPARE
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-white/55 sm:text-base">
            Consistency matters. Build a balanced weekly routine around
            practice, revision, and performance review.
          </p>
        </div>

        <div className="mb-5 flex justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-violet-300/20 bg-violet-300/[0.06] px-4 py-2 text-[10px] font-black tracking-[0.18em] text-violet-200">
            <Icon name="calendar" className="h-4 w-4" />
            SAMPLE WEEKLY ROUTINE
          </span>
        </div>

        <ol className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-7">
          {weeklyRoutine.map((item, index) => (
            <li
              key={item.day}
              className="relative flex min-h-36 flex-col rounded-2xl border border-white/[0.09] bg-[linear-gradient(150deg,rgba(15,23,42,0.82),rgba(8,15,32,0.72))] p-4 shadow-[0_18px_45px_rgba(2,6,23,0.25)] transition duration-300 hover:border-cyan-300/25 motion-reduce:transition-none"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200">
                <Icon name={item.icon} className="h-4 w-4" />
              </span>
              <span className="mt-4 text-[9px] font-black tracking-[0.16em] text-slate-500">
                {item.day}
              </span>
              <span className="mt-1 text-sm font-bold leading-5 text-white">
                {item.activity}
              </span>
              {index < weeklyRoutine.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-2 top-1/2 z-10 hidden -translate-y-1/2 text-cyan-300/60 lg:block"
                >
                  →
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className="mt-4 text-center text-xs leading-5 text-slate-500">
          A sample idea, not a required or automatically assigned schedule.
        </p>
      </ScrollReveal>
    </section>
  );
}
