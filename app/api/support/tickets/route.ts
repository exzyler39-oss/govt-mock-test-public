import { NextResponse } from "next/server";
import {
  isRecord,
  normalizeSupportCategory,
} from "@/lib/support";
import { createCustomerSupportTicket } from "@/lib/support-customer-tickets";
import {
  authenticateSupportRequest,
  hasOnlyKeys,
  readJsonRecord,
  supportJson,
} from "@/lib/support-server";

const ticketFields =
  "id, subject, category, status, priority, last_message_at, created_at, updated_at";

function redactDiagnosticValue(
  value: unknown,
  sensitiveValues: readonly string[],
): string | null {
  if (typeof value !== "string") return null;

  let redacted = value.replace(
    /Failing row contains [\s\S]*/gi,
    "Failing row contains [redacted row]",
  );
  for (const sensitiveValue of [...sensitiveValues].sort(
    (left, right) => right.length - left.length,
  )) {
    if (sensitiveValue.length >= 3) {
      redacted = redacted.split(sensitiveValue).join("[redacted input]");
    }
  }

  return redacted
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(
      /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi,
      "[redacted id]",
    )
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
      "[redacted token]",
    )
    .replace(
      /\b(?:sb_secret|sb_publishable)_[A-Za-z0-9_-]+\b/gi,
      "[redacted key]",
    )
    .replace(
      /\b(password|access[_-]?token|refresh[_-]?token|cookie|authorization)\b["']?\s*[:=]\s*["']?[^,\s;"']+/gi,
      "$1=[redacted]",
    )
    .slice(0, 2000);
}

function logSupportFailure(
  operation: string,
  error: unknown,
  sensitiveValues: readonly string[] = [],
) {
  const errorRecord = isRecord(error) ? error : null;
  const rawMessage =
    typeof errorRecord?.message === "string"
      ? errorRecord.message
      : error instanceof Error
        ? error.message
        : typeof error === "string"
          ? error
          : null;
  const diagnostic = {
    code: redactDiagnosticValue(errorRecord?.code, sensitiveValues),
    message: redactDiagnosticValue(rawMessage, sensitiveValues),
    details: redactDiagnosticValue(errorRecord?.details, sensitiveValues),
    hint: redactDiagnosticValue(errorRecord?.hint, sensitiveValues),
  };

  console.error(`[support-ticket] ${operation}: ${JSON.stringify(diagnostic)}`);
}

export async function GET() {
  const { supabase, user, error } = await authenticateSupportRequest();
  if (error) {
    console.error("Failed to authenticate support ticket request.");
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in to view your support requests." }, 401);
  }

  const { data, error: ticketsError } = await supabase
    .from("support_tickets")
    .select(ticketFields)
    .eq("user_id", user.id)
    .order("last_message_at", { ascending: false });

  if (ticketsError) {
    console.error("Failed to load customer support tickets.", ticketsError);
    return supportJson({ error: "Unable to load support requests." }, 500);
  }

  return supportJson({ tickets: data ?? [] });
}

export async function POST(request: Request) {
  let authentication: Awaited<ReturnType<typeof authenticateSupportRequest>>;
  try {
    authentication = await authenticateSupportRequest();
  } catch (cause) {
    logSupportFailure("authentication lookup threw", cause);
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }

  const { user, error } = authentication;
  if (error) {
    logSupportFailure("authentication lookup failed", error);
    return supportJson({ error: "Unable to authenticate request." }, 500);
  }
  if (!user) {
    return supportJson({ error: "Sign in before creating a support request." }, 401);
  }

  const body = await readJsonRecord(request);
  if (
    !body ||
    !hasOnlyKeys(body, ["subject", "category", "message"]) ||
    typeof body.subject !== "string" ||
    typeof body.category !== "string" ||
    typeof body.message !== "string"
  ) {
    return supportJson({ error: "Enter a valid support request." }, 400);
  }

  const subject = body.subject.trim();
  const message = body.message.trim();
  if (subject.length < 3 || subject.length > 120) {
    return supportJson(
      { error: "Subject must be between 3 and 120 characters." },
      400,
    );
  }
  const category = normalizeSupportCategory(body.category);
  if (!category) {
    return supportJson({ error: "Choose a valid support category." }, 400);
  }
  if (message.length < 1 || message.length > 5000) {
    return supportJson(
      { error: "Message must be between 1 and 5000 characters." },
      400,
    );
  }

  const sensitiveValues = [user.id, subject, message];
  const createdResult = await createCustomerSupportTicket(
    {
      customerId: user.id,
      subject,
      category,
      message,
    },
    undefined,
    (operation, warningError) => {
      logSupportFailure(operation, warningError, sensitiveValues);
    },
  );

  if (!createdResult.ok) {
    logSupportFailure(
      createdResult.operation,
      createdResult.error,
      sensitiveValues,
    );
    return supportJson({ error: "Unable to create support request." }, 500);
  }

  return NextResponse.json(
    {
      ticket: createdResult.ticket,
      reference: createdResult.reference,
    },
    {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
