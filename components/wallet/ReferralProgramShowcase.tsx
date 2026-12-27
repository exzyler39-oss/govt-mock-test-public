"use client";

import Link from "@/components/MotionLink";
import { MotionConfig, motion } from "framer-motion";
import styles from "./ReferralProgramShowcase.module.css";

type ReferralShowcaseMode = "visitor" | "free_user";

type ReferralProgramShowcaseProps = {
  mode: ReferralShowcaseMode;
  eligibilityReason?: string | null;
  referralsEnabled?: boolean;
};

const HOW_IT_WORKS_STEPS = [
  {
    number: "01",
    title: "Purchase the ₹349 Premium Plan",
    body: "Activate the ₹349 Pro Premium Plan through official subscription checkout.",
    icon: "crown",
  },
  {
    number: "02",
    title: "Unlock referral coupon creation",
    body: "Coupon creation privileges unlock automatically after server payment verification.",
    icon: "unlock",
  },
  {
    number: "03",
    title: "Create your own referral coupon",
    body: "Choose your custom alphanumeric coupon code and configure your discount-reward split.",
    icon: "ticket",
  },
  {
    number: "04",
    title: "Share it with friends",
    body: "Send your referral code or link to friends preparing for government exams.",
    icon: "share",
  },
  {
    number: "05",
    title: "Earn on verified purchases",
    body: "When someone makes an eligible and successfully verified purchase using your coupon, you earn the applicable commission.",
    icon: "check",
  },
  {
    number: "06",
    title: "Credited to Available Balance",
    body: "Your eligible commission is credited directly to your Available Balance.",
    icon: "wallet",
  },
] as const;

function StepIcon({ kind }: { kind: (typeof HOW_IT_WORKS_STEPS)[number]["icon"] }) {
  switch (kind) {
    case "crown":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <path d="m3 18 1.5-10 4.5 4 3-6 3 6 4.5-4L21 18z" />
          <path d="M5 21h14" />
        </svg>
      );
    case "unlock":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 7.6-1.8" />
        </svg>
      );
    case "ticket":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" />
          <path d="M9 12h6" />
        </svg>
      );
    case "share":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
        </svg>
      );
    case "check":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.2 2.4 2.4 4.6-4.8" />
        </svg>
      );
    case "wallet":
      return (
        <svg aria-hidden="true" className={styles.stepSvg} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.9" viewBox="0 0 24 24">
          <path d="M19 7V5.5A2.5 2.5 0 0 0 16.5 3h-11A2.5 2.5 0 0 0 3 5.5v13A2.5 2.5 0 0 0 5.5 21H19a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2H5.5A2.5 2.5 0 0 1 3 4.5" />
          <path d="M17 14h.01" />
        </svg>
      );
  }
}

export default function ReferralProgramShowcase({
  mode,
  eligibilityReason = null,
  referralsEnabled = true,
}: ReferralProgramShowcaseProps) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.section
        aria-label="Earn Through Referrals"
        className={styles.showcaseCard}
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28 }}
      >
        <div className={styles.heroBand}>
          <div className={styles.heroCopy}>
            <span className={styles.pill}>
              {mode === "visitor" ? "Referral & Rewards" : "Unlock Referral Earnings"}
            </span>
            <h2 className={styles.heading}>Earn Through Referrals</h2>
            <p className={styles.subtitle}>
              Share your referral coupon with others and earn commission on eligible purchases.
            </p>
          </div>

          <div className={styles.heroDiagram} aria-hidden="true">
            <div className={styles.diagramCard}>
              <span className={styles.diagramEyebrow}>₹349 Pro Plan</span>
              <strong className={styles.diagramValue}>Unlock Coupon</strong>
              <span className={styles.diagramMeta}>
                Direct Available Balance credit after verified purchase
              </span>
            </div>
          </div>
        </div>

        <div className={styles.eligibilityNotice}>
          <div className={styles.noticeIconWrap} aria-hidden="true">
            <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 16v-4M12 8h.01" />
            </svg>
          </div>
          <div className={styles.noticeCopy}>
            <p className={styles.noticeHeadline}>
              Referral coupon creation is available only to students with an active, successfully purchased ₹349 Premium Plan.
            </p>
            {mode === "free_user" && eligibilityReason && (
              <p className={styles.noticeReason}>{eligibilityReason}</p>
            )}
            <p className={styles.noticeDisclaimer}>
              Commissions are not fixed or guaranteed and depend on eligible, successfully verified purchases under active referral rules.
            </p>
          </div>
        </div>

        <div className={styles.stepsGrid}>
          {HOW_IT_WORKS_STEPS.map((step) => (
            <article className={styles.stepCard} key={step.number}>
              <div className={styles.stepTop}>
                <span className={styles.stepBadge}>Step {step.number}</span>
                <span className={styles.stepIconWrap}>
                  <StepIcon kind={step.icon} />
                </span>
              </div>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepBody}>{step.body}</p>
            </article>
          ))}
        </div>

        <div className={styles.ctaBar}>
          <div className={styles.ctaCopy}>
            <strong className={styles.ctaTitle}>
              {mode === "free_user" ? "Unlock Referral Earnings" : "Ready to unlock referral coupons?"}
            </strong>
            <span className={styles.ctaSubtext}>
              {!referralsEnabled
                ? "Referral coupon creation is temporarily paused by administrator settings."
                : mode === "visitor"
                  ? "Sign in to check your account or purchase the ₹349 Premium Plan through official checkout."
                  : "Upgrade to the ₹349 Pro Premium Plan through official checkout to start creating coupons."}
            </span>
          </div>

          <div className={styles.ctaActions}>
            <Link className={styles.primaryCta} href="/subscription/checkout?plan=pro">
              Purchase ₹349 Premium Plan
            </Link>
            {mode === "visitor" ? (
              <Link className={styles.secondaryCta} href="/login">
                Log in
              </Link>
            ) : (
              <Link className={styles.secondaryCta} href="/subscription">
                View Plans
              </Link>
            )}
          </div>
        </div>
      </motion.section>
    </MotionConfig>
  );
}
