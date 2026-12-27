import { formatPaise } from "@/lib/referrals/pricing";

export type WithdrawalWalletBalances = {
  availableBalancePaise: number;
  reservedBalancePaise: number;
  pendingBalancePaise: number;
  withdrawnTotalPaise: number;
  clawbackDeficitPaise: number;
  isFrozen: boolean;
};

export type WithdrawalPolicyContext = {
  minWithdrawalPaise: number;
  withdrawalsEnabled: boolean;
  kycHoldActive: boolean;
  kycHoldReason: string;
};

export type WithdrawalPreviewResult =
  | {
      ok: true;
      requestedAmountPaise: number;
      remainingWithdrawablePaise: number;
      reservedAfterRequestPaise: number;
      afterSettlementAvailablePaise: number;
      afterSettlementWithdrawnPaise: number;
      submissionBlockedByCompliance: boolean;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Pure integer-paise preparation calculator for student withdrawal requests.
 * Checks eligibility against available balance, minimum threshold, freeze state,
 * and open clawback deficits without mutating any state or collecting payout details.
 */
export function calculateWithdrawalPreview(params: {
  wallet: WithdrawalWalletBalances;
  policy: WithdrawalPolicyContext;
  requestedAmountPaise: number;
}): WithdrawalPreviewResult {
  const { wallet, policy, requestedAmountPaise } = params;

  if (!Number.isInteger(requestedAmountPaise) || requestedAmountPaise <= 0) {
    return {
      ok: false,
      error: "Enter a positive withdrawal amount in whole paise/rupees.",
    };
  }

  if (wallet.isFrozen) {
    return {
      ok: false,
      error: "Wallet is currently frozen by an administrator.",
    };
  }

  if (wallet.clawbackDeficitPaise > 0) {
    return {
      ok: false,
      error: `Clear outstanding clawback deficit (${formatPaise(wallet.clawbackDeficitPaise)}) before withdrawing.`,
    };
  }

  if (requestedAmountPaise < policy.minWithdrawalPaise) {
    return {
      ok: false,
      error: `Minimum withdrawal amount is ${formatPaise(policy.minWithdrawalPaise)}.`,
    };
  }

  if (requestedAmountPaise > wallet.availableBalancePaise) {
    return {
      ok: false,
      error: `Requested ${formatPaise(requestedAmountPaise)} exceeds available balance (${formatPaise(wallet.availableBalancePaise)}).`,
    };
  }

  const remainingWithdrawablePaise =
    wallet.availableBalancePaise - requestedAmountPaise;
  const reservedAfterRequestPaise =
    wallet.reservedBalancePaise + requestedAmountPaise;

  return {
    ok: true,
    requestedAmountPaise,
    remainingWithdrawablePaise,
    reservedAfterRequestPaise,
    afterSettlementAvailablePaise: remainingWithdrawablePaise,
    afterSettlementWithdrawnPaise:
      wallet.withdrawnTotalPaise + requestedAmountPaise,
    submissionBlockedByCompliance:
      !policy.withdrawalsEnabled || policy.kycHoldActive,
  };
}

export type SimulatedWithdrawalRequest = {
  id: string;
  userId: string;
  amountPaise: number;
  status:
    | "hold_kyc_pending"
    | "requested"
    | "under_review"
    | "approved"
    | "processing"
    | "paid"
    | "rejected"
    | "cancelled";
  paymentReference: string | null;
  hasReservationHold: boolean;
};

export type SimulatedLedgerEntry = {
  entryType: "withdrawal_hold" | "withdrawal_release" | "withdrawal_paid";
  direction: "debit" | "credit";
  amountPaise: number;
  reservedDeltaPaise: number;
  balanceAfterPaise: number;
  reservedBalanceAfterPaise: number;
  idempotencyKey: string;
};

/**
 * Deterministic in-memory accounting transition helper mirroring the SQL RPCs
 * (`create_withdrawal_request_with_reservation`, `cancel_own_withdrawal_request`,
 * `admin_settle_withdrawal_request`) for unit and concurrency testing.
 */
export function reserveWithdrawalAccounting(params: {
  wallet: WithdrawalWalletBalances;
  policy: WithdrawalPolicyContext;
  requestId: string;
  userId: string;
  requestedAmountPaise: number;
}):
  | {
      ok: true;
      wallet: WithdrawalWalletBalances;
      request: SimulatedWithdrawalRequest;
      ledger: SimulatedLedgerEntry;
    }
  | { ok: false; status: 400 | 403; error: string } {
  const { wallet, policy, requestId, userId, requestedAmountPaise } = params;

  if (!policy.withdrawalsEnabled || policy.kycHoldActive) {
    return {
      ok: false,
      status: 403,
      error: policy.kycHoldReason,
    };
  }

  const check = calculateWithdrawalPreview({
    wallet,
    policy,
    requestedAmountPaise,
  });
  if (!check.ok) {
    return { ok: false, status: 400, error: check.error };
  }

  const nextWallet: WithdrawalWalletBalances = {
    ...wallet,
    availableBalancePaise: check.remainingWithdrawablePaise,
    reservedBalancePaise: check.reservedAfterRequestPaise,
  };

  return {
    ok: true,
    wallet: nextWallet,
    request: {
      id: requestId,
      userId,
      amountPaise: requestedAmountPaise,
      status: "requested",
      paymentReference: null,
      hasReservationHold: true,
    },
    ledger: {
      entryType: "withdrawal_hold",
      direction: "debit",
      amountPaise: requestedAmountPaise,
      reservedDeltaPaise: requestedAmountPaise,
      balanceAfterPaise: nextWallet.availableBalancePaise,
      reservedBalanceAfterPaise: nextWallet.reservedBalancePaise,
      idempotencyKey: `withdrawal_hold:${requestId}`,
    },
  };
}

export function cancelWithdrawalAccounting(params: {
  wallet: WithdrawalWalletBalances;
  request: SimulatedWithdrawalRequest;
  actingUserId: string;
}):
  | {
      ok: true;
      wallet: WithdrawalWalletBalances;
      request: SimulatedWithdrawalRequest;
      ledger: SimulatedLedgerEntry | null;
    }
  | { ok: false; status: 400 | 403; error: string } {
  const { wallet, request, actingUserId } = params;

  if (request.userId !== actingUserId) {
    return { ok: false, status: 403, error: "You can only cancel your own withdrawal request." };
  }

  if (
    request.status === "paid" ||
    request.status === "rejected" ||
    request.status === "cancelled" ||
    request.status === "processing"
  ) {
    return {
      ok: false,
      status: 400,
      error: "Withdrawal request cannot be cancelled in its current state.",
    };
  }

  if (!request.hasReservationHold) {
    return {
      ok: true,
      wallet,
      request: { ...request, status: "cancelled" },
      ledger: null,
    };
  }

  if (wallet.reservedBalancePaise < request.amountPaise) {
    return {
      ok: false,
      status: 400,
      error: "Reserved balance is inconsistent for cancellation.",
    };
  }

  const nextWallet: WithdrawalWalletBalances = {
    ...wallet,
    reservedBalancePaise: wallet.reservedBalancePaise - request.amountPaise,
    availableBalancePaise: wallet.availableBalancePaise + request.amountPaise,
  };

  return {
    ok: true,
    wallet: nextWallet,
    request: {
      ...request,
      status: "cancelled",
      hasReservationHold: false,
    },
    ledger: {
      entryType: "withdrawal_release",
      direction: "credit",
      amountPaise: request.amountPaise,
      reservedDeltaPaise: -request.amountPaise,
      balanceAfterPaise: nextWallet.availableBalancePaise,
      reservedBalanceAfterPaise: nextWallet.reservedBalancePaise,
      idempotencyKey: `withdrawal_release:${request.id}`,
    },
  };
}

export function settleWithdrawalAccounting(params: {
  wallet: WithdrawalWalletBalances;
  policy: WithdrawalPolicyContext;
  request: SimulatedWithdrawalRequest;
  paymentReference: string;
  permissions: { canManagePayments: boolean; canManageReferrals: boolean };
}):
  | {
      ok: true;
      wallet: WithdrawalWalletBalances;
      request: SimulatedWithdrawalRequest;
      ledger: SimulatedLedgerEntry;
    }
  | { ok: false; status: 400 | 403 | 409; error: string } {
  const { wallet, policy, request, paymentReference, permissions } = params;

  if (!permissions.canManagePayments || !permissions.canManageReferrals) {
    return {
      ok: false,
      status: 403,
      error: "Payment and referral management permissions are required for settlement.",
    };
  }

  if (!policy.withdrawalsEnabled || policy.kycHoldActive) {
    return {
      ok: false,
      status: 403,
      error: "Real-money payouts and settlement remain disabled while compliance hold is active.",
    };
  }

  const cleanRef = paymentReference.trim();
  if (cleanRef.length < 6 || cleanRef.length > 120) {
    return {
      ok: false,
      status: 400,
      error: "Provide a valid verified payment reference (6 to 120 characters).",
    };
  }

  if (
    request.status === "paid" ||
    request.status === "rejected" ||
    request.status === "cancelled"
  ) {
    return {
      ok: false,
      status: 409,
      error: "Withdrawal request is already finalized.",
    };
  }

  if (wallet.isFrozen) {
    return {
      ok: false,
      status: 403,
      error: "Wallet is currently frozen by an administrator.",
    };
  }

  if (wallet.clawbackDeficitPaise > 0) {
    return {
      ok: false,
      status: 400,
      error: `Clear outstanding clawback deficit (${formatPaise(wallet.clawbackDeficitPaise)}) before settlement.`,
    };
  }

  if (request.hasReservationHold) {
    if (wallet.reservedBalancePaise < request.amountPaise) {
      return {
        ok: false,
        status: 400,
        error: "Reserved balance is insufficient for settlement.",
      };
    }

    const nextWallet: WithdrawalWalletBalances = {
      ...wallet,
      reservedBalancePaise: wallet.reservedBalancePaise - request.amountPaise,
      withdrawnTotalPaise: wallet.withdrawnTotalPaise + request.amountPaise,
    };

    return {
      ok: true,
      wallet: nextWallet,
      request: {
        ...request,
        status: "paid",
        paymentReference: cleanRef,
        hasReservationHold: false,
      },
      ledger: {
        entryType: "withdrawal_paid",
        direction: "debit",
        amountPaise: 0,
        reservedDeltaPaise: -request.amountPaise,
        balanceAfterPaise: nextWallet.availableBalancePaise,
        reservedBalanceAfterPaise: nextWallet.reservedBalancePaise,
        idempotencyKey: `withdrawal_paid:${request.id}`,
      },
    };
  }

  if (wallet.availableBalancePaise < request.amountPaise) {
    return {
      ok: false,
      status: 400,
      error: "Available wallet balance is insufficient for settlement.",
    };
  }

  const nextWallet: WithdrawalWalletBalances = {
    ...wallet,
    availableBalancePaise: wallet.availableBalancePaise - request.amountPaise,
    withdrawnTotalPaise: wallet.withdrawnTotalPaise + request.amountPaise,
  };

  return {
    ok: true,
    wallet: nextWallet,
    request: {
      ...request,
      status: "paid",
      paymentReference: cleanRef,
      hasReservationHold: false,
    },
    ledger: {
      entryType: "withdrawal_paid",
      direction: "debit",
      amountPaise: request.amountPaise,
      reservedDeltaPaise: 0,
      balanceAfterPaise: nextWallet.availableBalancePaise,
      reservedBalanceAfterPaise: nextWallet.reservedBalancePaise,
      idempotencyKey: `withdrawal_paid:${request.id}`,
    },
  };
}
