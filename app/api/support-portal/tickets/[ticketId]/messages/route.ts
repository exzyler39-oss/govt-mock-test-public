import { NextResponse } from "next/server";
import {
  SUPPORT_ATTACHMENT_MAX_BYTES,
  SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE,
} from "@/lib/support-portal-attachments";
import {
  getSupportTicketDetail,
  postSupportTicketMessage,
} from "@/lib/support-portal-ticket-detail";
import { hasOnlyKeys, readJsonRecord } from "@/lib/support-server";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };
const ACCEPTED_FORM_KEYS = new Set([
  "body",
  "isInternal",
  "clientSubmissionId",
  "attachments",
]);

type RouteContext = { params: Promise<{ ticketId: string }> };

function jsonResponse(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: responseHeaders });
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  const result = await getSupportTicketDetail(ticketId);

  if (!result.ok) {
    return jsonResponse(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      result.status,
    );
  }

  return jsonResponse(
    {
      ticket: result.ticket,
      messages: result.messages,
      attachments: result.attachments,
    },
    200,
  );
}

export async function POST(request: Request, { params }: RouteContext) {
  const { ticketId } = await params;
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";

  let rawBody: unknown;
  let isInternal: unknown;
  let clientSubmissionId: unknown;
  const attachments: Array<{
    name: string;
    mimeType: string;
    bytes: Uint8Array;
  }> = [];

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({ error: "Invalid multipart form request." }, 400);
    }

    for (const key of formData.keys()) {
      if (!ACCEPTED_FORM_KEYS.has(key)) {
        return jsonResponse(
          { error: "Unsupported message submission fields." },
          400,
        );
      }
    }

    rawBody = formData.get("body");
    clientSubmissionId = formData.get("clientSubmissionId");
    const rawIsInternal = formData.get("isInternal");
    if (rawIsInternal === "true") {
      isInternal = true;
    } else if (rawIsInternal === "false") {
      isInternal = false;
    } else {
      isInternal = null;
    }

    const uploadedEntries = formData.getAll("attachments");
    if (uploadedEntries.length > SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE) {
      return jsonResponse(
        {
          error: `Attach at most ${SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE} files per message.`,
        },
        400,
      );
    }

    for (const entry of uploadedEntries) {
      if (!(entry instanceof File)) {
        return jsonResponse({ error: "Invalid attachment upload." }, 400);
      }
      if (entry.size === 0 || entry.size > SUPPORT_ATTACHMENT_MAX_BYTES) {
        return jsonResponse(
          {
            error:
              entry.size === 0
                ? "Attached files cannot be empty."
                : "Each attachment must be 5 MB or smaller.",
          },
          400,
        );
      }

      const bytes = new Uint8Array(await entry.arrayBuffer());
      attachments.push({
        name: entry.name,
        mimeType: entry.type,
        bytes,
      });
    }
  } else {
    const payload = await readJsonRecord(request);
    if (
      !payload ||
      !hasOnlyKeys(payload, ["body", "isInternal", "clientSubmissionId"])
    ) {
      return jsonResponse({ error: "Enter a valid support message payload." }, 400);
    }
    rawBody = payload.body;
    isInternal = payload.isInternal;
    clientSubmissionId = payload.clientSubmissionId;
  }

  const result = await postSupportTicketMessage({
    ticketId,
    body: rawBody,
    isInternal,
    clientSubmissionId,
    attachments,
  });

  if (!result.ok) {
    return jsonResponse(
      {
        error: result.error,
        ...(result.duplicate ? { duplicate: true } : {}),
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      result.status,
    );
  }

  return jsonResponse(
    {
      message: result.message,
      attachments: result.attachments,
      ticketStatus: result.ticketStatus,
      attachmentWarning: result.attachmentWarning,
    },
    201,
  );
}
