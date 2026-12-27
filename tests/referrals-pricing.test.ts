import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  formatPaise,
  isValidCouponCodeFormat,
  normalizeCouponCode,
  rupeesToPaise,
  validateReferralSplitPaise,
} from "@/lib/referrals/pricing";

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
}

test("Referral coupon formatting and integer-paise split rules validate configurable pools", () => {
  assert.equal(normalizeCouponCode("  study-50! "), "STUDY50");
  assert.equal(isValidCouponCodeFormat("STUDY50"), true);
  assert.equal(isValidCouponCodeFormat("AB"), false);
  assert.equal(isValidCouponCodeFormat("TOO_LONG_COUPON_CODE_12345"), false);

  assert.equal(rupeesToPaise(379), 37900);
  assert.equal(rupeesToPaise(49.5), 4950);
  assert.equal(formatPaise(10000), "₹100");
  assert.equal(formatPaise(10050), "₹100.50");
  assert.equal(formatPaise(0), "₹0");

  // Default example split: ₹379 plan, ₹100 pool, ₹50 discount + ₹50 reward -> ₹329 payable
  const split = validateReferralSplitPaise({
    discountPaise: 5000,
    rewardPaise: 5000,
    rewardPoolPaise: 10000,
    maxDiscountPaise: 10000,
    maxRewardPaise: 10000,
    minPayableAmountPaise: 100,
    planPricePaise: 37900,
  });
  assert.equal(split.ok, true);
  if (split.ok) {
    assert.equal(split.finalPayablePaise, 32900);
  }

  // Admin raises reward pool to ₹150 dynamically -> ₹90 discount + ₹60 reward is valid
  const customPool = validateReferralSplitPaise({
    discountPaise: 9000,
    rewardPaise: 6000,
    rewardPoolPaise: 15000,
    maxDiscountPaise: 10000,
    maxRewardPaise: 8000,
    minPayableAmountPaise: 5000,
    planPricePaise: 19900,
  });
  assert.equal(customPool.ok, true);
  if (customPool.ok) {
    assert.equal(customPool.finalPayablePaise, 10900);
  }

  // Exceeding pool, exceeding cap, below min payable, or negative/zero-total rejected
  assert.equal(
    validateReferralSplitPaise({
      discountPaise: 7000,
      rewardPaise: 5000,
      rewardPoolPaise: 10000,
      maxDiscountPaise: 10000,
      maxRewardPaise: 10000,
    }).ok,
    false,
  );
  assert.equal(
    validateReferralSplitPaise({
      discountPaise: 9000,
      rewardPaise: 1000,
      rewardPoolPaise: 10000,
      maxDiscountPaise: 6000,
      maxRewardPaise: 10000,
    }).ok,
    false,
  );
  assert.equal(
    validateReferralSplitPaise({
      discountPaise: 15000,
      rewardPaise: 0,
      rewardPoolPaise: 20000,
      maxDiscountPaise: 20000,
      maxRewardPaise: 20000,
      minPayableAmountPaise: 5000,
      planPricePaise: 19900,
    }).ok,
    false,
  );
  assert.equal(
    validateReferralSplitPaise({
      discountPaise: 0,
      rewardPaise: 0,
      rewardPoolPaise: 10000,
      maxDiscountPaise: 10000,
      maxRewardPaise: 10000,
    }).ok,
    false,
  );

  // Floating-point fractional rupees normalize safely to exact integer paise
  assert.equal(rupeesToPaise(199.99), 19999);
  assert.equal(validateReferralSplitPaise({
    discountPaise: 5000.5,
    rewardPaise: 5000,
    rewardPoolPaise: 10000,
    maxDiscountPaise: 10000,
    maxRewardPaise: 10000,
  }).ok, false);
});

test("Referral database migration & transactional test suite uphold security, compliance, and RLS boundaries", () => {
  const migrationSql = readRepoFile(
    "supabase/migrations/20261209000000_referral_and_wallet_foundation.sql",
  );
  const verificationSqlPath = path.join(
    process.cwd(),
    "tests/local/referral-wallet-transactional-verification.sql",
  );
  const verificationSql = fs.existsSync(verificationSqlPath)
    ? fs.readFileSync(verificationSqlPath, "utf8")
    : null;

  for (const table of [
    "referral_settings",
    "referral_coupons",
    "referral_attributions",
    "referral_rewards",
    "wallet_accounts",
    "wallet_transactions",
    "withdrawal_requests",
  ]) {
    assert.match(
      migrationSql,
      new RegExp(`alter table public\\.${table} enable row level security;`),
    );
    assert.match(
      migrationSql,
      new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated;`),
    );
  }

  assert.match(migrationSql, /referrals\.view/);
  assert.match(migrationSql, /referrals\.manage/);
  assert.match(migrationSql, /settings\.manage/);
  assert.match(migrationSql, /reward_hold_days/);
  assert.match(migrationSql, /release_mature_referral_rewards/);
  assert.match(migrationSql, /admin_update_referral_reward_hold_days/);
  assert.match(migrationSql, /v_status = 'pending' and p_target_status = 'cancelled'/);
  assert.match(migrationSql, /coalesce\(po\.metadata->>'purpose', 'subscription'\) <> 'tip'/);
  assert.match(migrationSql, /pending_delta_paise/);
  assert.match(migrationSql, /prevent_wallet_transaction_mutation/);
  assert.match(migrationSql, /flag_referral_order_for_admin_review/);
  assert.match(migrationSql, /admin_review_withdrawal_request/);
  assert.match(migrationSql, /v_reward\.status in \('reversed', 'cancelled'\)/);
  assert.match(migrationSql, /starter.*plus.*pro/);
  assert.match(migrationSql, /set search_path = public, pg_temp/);

  const stagedMigrationSql = readRepoFile(
    "supabase/migrations/20261215000000_withdrawal_reservation_and_manual_settlement.sql",
  );
  assert.match(stagedMigrationSql, /reserved_balance_paise/);
  assert.match(stagedMigrationSql, /create_withdrawal_request_with_reservation/);
  assert.match(stagedMigrationSql, /cancel_own_withdrawal_request/);
  assert.match(stagedMigrationSql, /admin_settle_withdrawal_request/);
  assert.match(stagedMigrationSql, /withdrawals_enabled[\s\S]*kyc_hold_active/);
  assert.match(stagedMigrationSql, /payments\.manage/);
  assert.match(stagedMigrationSql, /revoke all on function public\.admin_settle_withdrawal_request[\s\S]*from public, anon, authenticated;/);
  assert.doesNotMatch(
    stagedMigrationSql,
    /add column[^\n]*(upi_id|bank_account|ifsc|aadhaar|pan_number)/i,
  );

  if (verificationSql) {
    assert.match(verificationSql, /admin_settle_withdrawal_request/);
    assert.match(verificationSql, /rollback;/i);
  }
});
