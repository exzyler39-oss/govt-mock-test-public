export const SUPPORT_ATTACHMENT_BUCKET = "support-attachments";
export const SUPPORT_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB (matches DB check <= 5242880)
export const SUPPORT_ATTACHMENT_MAX_FILES_PER_MESSAGE = 3;
export const SUPPORT_ATTACHMENT_SIGNED_URL_TTL_SECONDS = 60;

export const SUPPORT_ATTACHMENT_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "text/plain",
] as const;

export type SupportAttachmentMimeType =
  (typeof SUPPORT_ATTACHMENT_ALLOWED_MIME_TYPES)[number];

const MIME_TO_EXTENSIONS: Record<
  SupportAttachmentMimeType,
  readonly string[]
> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt"],
};

const CANONICAL_EXTENSION_BY_MIME: Record<SupportAttachmentMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

export type ValidatedSupportAttachment = {
  fileName: string;
  mimeType: SupportAttachmentMimeType;
  extension: string;
  byteSize: number;
  bytes: Uint8Array;
};

export function sanitizeSupportAttachmentFileName(
  rawName: string,
  fallbackExtension: string,
): string {
  const baseName = rawName.split(/[/\\]/).pop() ?? "";
  const cleaned = baseName
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\.\.+/g, ".")
    .trim();

  if (!cleaned) {
    return `attachment.${fallbackExtension}`;
  }

  if (cleaned.length <= 200) {
    return cleaned;
  }

  const extSuffix = `.${fallbackExtension}`;
  const maxStemLength = Math.max(1, 200 - extSuffix.length);
  return `${cleaned.slice(0, maxStemLength)}${extSuffix}`;
}

export function extractFileExtension(fileName: string): string {
  const baseName = (fileName.split(/[/\\]/).pop() ?? "").trim();
  const lastDot = baseName.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === baseName.length - 1) return "";
  return baseName.slice(lastDot + 1).toLowerCase();
}

export function detectSupportAttachmentMimeType(
  bytes: Uint8Array,
  declaredMimeType?: string | null,
): SupportAttachmentMimeType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return "image/webp";
  }

  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  ) {
    return "application/pdf";
  }

  if (declaredMimeType === "text/plain" && bytes.length > 0) {
    if (bytes.includes(0x00)) {
      return null;
    }
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return "text/plain";
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Validates uploaded attachment byte size, MIME type, filename extension,
 * and magic bytes / UTF-8 structure on the server.
 */
export function validateSupportAttachmentFile(input: {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}):
  | { ok: true; file: ValidatedSupportAttachment }
  | { ok: false; error: string } {
  if (input.bytes.byteLength === 0) {
    return { ok: false, error: "Attached files cannot be empty." };
  }

  if (input.bytes.byteLength > SUPPORT_ATTACHMENT_MAX_BYTES) {
    return {
      ok: false,
      error: "Each attachment must be 5 MB or smaller.",
    };
  }

  const normalizedDeclaredMime = input.mimeType.trim().toLowerCase();
  if (
    !SUPPORT_ATTACHMENT_ALLOWED_MIME_TYPES.includes(
      normalizedDeclaredMime as SupportAttachmentMimeType,
    )
  ) {
    return {
      ok: false,
      error: "Allowed attachment types are JPEG, PNG, WebP, PDF, and plain text (.txt).",
    };
  }

  const expectedMime = normalizedDeclaredMime as SupportAttachmentMimeType;
  const extension = extractFileExtension(input.name);
  if (!MIME_TO_EXTENSIONS[expectedMime].includes(extension)) {
    return {
      ok: false,
      error: "Attachment file extension does not match its allowed file type.",
    };
  }

  const detectedMime = detectSupportAttachmentMimeType(input.bytes, expectedMime);
  if (!detectedMime || detectedMime !== expectedMime) {
    return {
      ok: false,
      error: "Attachment content does not match a valid allowed file format.",
    };
  }

  const canonicalExt = CANONICAL_EXTENSION_BY_MIME[detectedMime];
  return {
    ok: true,
    file: {
      fileName: sanitizeSupportAttachmentFileName(input.name, canonicalExt),
      mimeType: detectedMime,
      extension: canonicalExt,
      byteSize: input.bytes.byteLength,
      bytes: input.bytes,
    },
  };
}

/**
 * Generates an unpredictable, path-traversal-safe storage key scoped strictly
 * to the validated ticket and message UUIDs.
 */
export function generateSupportAttachmentStoragePath(
  ticketId: string,
  messageId: string,
  extension: string,
  uniqueId: string = crypto.randomUUID(),
): string {
  const safeExt = extension.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `tickets/${ticketId}/${messageId}/${uniqueId}.${safeExt}`;
}

export function formatSupportAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
