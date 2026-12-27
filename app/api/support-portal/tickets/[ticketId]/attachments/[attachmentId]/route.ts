import { NextResponse } from "next/server";
import { getSupportTicketAttachmentDownload } from "@/lib/support-portal-ticket-detail";

export const dynamic = "force-dynamic";

const responseHeaders = { "Cache-Control": "private, no-store" };

type RouteContext = {
  params: Promise<{ ticketId: string; attachmentId: string }>;
};

export async function GET(_request: Request, { params }: RouteContext) {
  const { ticketId, attachmentId } = await params;
  const result = await getSupportTicketAttachmentDownload({
    ticketId,
    attachmentId,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.status === 500 ? { unavailable: result.unavailable } : {}),
      },
      { status: result.status, headers: responseHeaders },
    );
  }

  return NextResponse.json(
    {
      signedUrl: result.signedUrl,
      fileName: result.fileName,
      mimeType: result.mimeType,
      byteSize: result.byteSize,
      expiresInSeconds: result.expiresInSeconds,
    },
    { status: 200, headers: responseHeaders },
  );
}
