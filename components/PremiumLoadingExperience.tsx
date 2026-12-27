"use client";

import { normalizeThemePreference, useTheme, type ThemeValue } from "@/components/ThemeProvider";

type LoadingState = "instructions" | "questions" | "result";

const defaultMessages: Record<
  LoadingState,
  { primary: string; secondary: string }
> = {
  instructions: {
    primary: "Preparing your test",
    secondary: "Getting everything ready...",
  },
  questions: {
    primary: "Preparing your mock test",
    secondary: "Loading questions...",
  },
  result: {
    primary: "Analysing your performance",
    secondary: "Preparing your result...",
  },
};

function LoadingVisual({ state }: { state: LoadingState }) {
  if (state === "result") {
    return (
      <div className="premium-loading-visual premium-loading-visual--result">
        <div className="premium-loading-result-chip premium-loading-result-chip--one">
          <span />
          <span />
          <span />
        </div>
        <div className="premium-loading-result-chip premium-loading-result-chip--two">
          <span />
          <span />
          <span />
        </div>
        <div className="premium-loading-panel premium-loading-result-panel">
          <div className="premium-loading-panel-heading">
            <span className="premium-loading-check">✓</span>
            <span className="premium-loading-heading-line" />
          </div>
          <div className="premium-loading-chart" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="premium-loading-result-metrics">
            <span />
            <span />
            <span />
          </div>
        </div>
      </div>
    );
  }

  if (state === "questions") {
    return (
      <div className="premium-loading-visual premium-loading-visual--questions">
        <div className="premium-loading-paper premium-loading-paper--back" />
        <div className="premium-loading-panel premium-loading-paper">
          <div className="premium-loading-panel-heading">
            <span className="premium-loading-paper-number">01</span>
            <span className="premium-loading-heading-line" />
          </div>
          <div className="premium-loading-question">
            <span className="premium-loading-question-number">1</span>
            <span className="premium-loading-question-lines">
              <i />
              <i />
            </span>
          </div>
          <div className="premium-loading-question">
            <span className="premium-loading-question-number">2</span>
            <span className="premium-loading-question-lines">
              <i />
              <i />
            </span>
          </div>
          <div className="premium-loading-question premium-loading-question--last">
            <span className="premium-loading-question-number">3</span>
            <span className="premium-loading-question-lines">
              <i />
              <i />
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="premium-loading-visual premium-loading-visual--instructions">
      <div className="premium-loading-instruction-piece premium-loading-instruction-piece--one" />
      <div className="premium-loading-instruction-piece premium-loading-instruction-piece--two" />
      <div className="premium-loading-panel premium-loading-instructions-panel">
        <div className="premium-loading-panel-heading">
          <span className="premium-loading-ready-dot" />
          <span className="premium-loading-heading-line" />
        </div>
        <div className="premium-loading-instruction-row">
          <span className="premium-loading-instruction-icon">✓</span>
          <span />
        </div>
        <div className="premium-loading-instruction-row">
          <span className="premium-loading-instruction-icon">✓</span>
          <span />
        </div>
        <div className="premium-loading-instruction-footer">
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}

export default function PremiumLoadingExperience({
  state,
  appearance,
  primaryMessage,
  secondaryMessage,
}: {
  state: LoadingState;
  appearance?: ThemeValue;
  primaryMessage?: string;
  secondaryMessage?: string;
}) {
  const { resolvedTheme } = useTheme();
  const resolvedAppearance = normalizeThemePreference(appearance ?? resolvedTheme);
  const messages = defaultMessages[state];

  return (
    <main
      className={`premium-loading-page premium-loading-page--${resolvedAppearance}`}
    >
      <section
        className="premium-loading-card"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        aria-busy="true"
      >
        <div className="premium-loading-art" aria-hidden="true">
          <div className="premium-loading-art-glow" />
          <div className="premium-loading-sweep" />
          <LoadingVisual state={state} />
        </div>
        <div className="premium-loading-copy">
          <h1>{primaryMessage ?? messages.primary}</h1>
          <p>{secondaryMessage ?? messages.secondary}</p>
        </div>
        <span className="sr-only">Please wait while we prepare your test.</span>
      </section>
    </main>
  );
}
