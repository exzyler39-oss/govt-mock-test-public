import { NextResponse } from "next/server";
import { getAuthenticatedProfileUser, profileResponseHeaders } from "@/lib/profile-api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const avatarBucket = "avatars";
const maxAvatarBytes = 2 * 1024 * 1024;
const allowedAvatarTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

function detectAvatarMimeType(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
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
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function POST(request: Request) {
  const authentication = await getAuthenticatedProfileUser();
  if (!authentication.user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: authentication.status ?? 401, headers: profileResponseHeaders },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Select a valid JPEG, PNG, or WebP image." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  const file = formData.get("avatar");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Select a profile photo to upload." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const extension = allowedAvatarTypes.get(file.type);
  if (!extension) {
    return NextResponse.json(
      { error: "Profile photos must be JPEG, PNG, or WebP." },
      { status: 400, headers: profileResponseHeaders },
    );
  }
  if (file.size === 0 || file.size > maxAvatarBytes) {
    return NextResponse.json(
      { error: "Profile photos must be no larger than 2 MB." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const fileBytes = Buffer.from(await file.arrayBuffer());
  const detectedMimeType = detectAvatarMimeType(fileBytes);
  if (!detectedMimeType || detectedMimeType !== file.type) {
    return NextResponse.json(
      { error: "The uploaded file content must be a valid JPEG, PNG, or WebP image." },
      { status: 400, headers: profileResponseHeaders },
    );
  }

  const userId = authentication.user.id;
  const { data: bucket, error: bucketError } =
    await supabaseAdmin.storage.getBucket(avatarBucket);
  if (bucketError || !bucket) {
    const { error: createError } = await supabaseAdmin.storage.createBucket(
      avatarBucket,
      {
        public: false,
        fileSizeLimit: maxAvatarBytes,
        allowedMimeTypes: [...allowedAvatarTypes.keys()],
      },
    );
    if (createError) {
      const { data: existingBucket, error: retryError } =
        await supabaseAdmin.storage.getBucket(avatarBucket);
      if (retryError || !existingBucket) {
        console.error("Unable to initialize the private avatar bucket:", createError);
        return NextResponse.json(
          { error: "Profile photo storage is unavailable. Your current avatar is unchanged." },
          { status: 503, headers: profileResponseHeaders },
        );
      }
    }
  } else if (bucket.public) {
    return NextResponse.json(
      { error: "Profile photo storage is not configured as private." },
      { status: 503, headers: profileResponseHeaders },
    );
  }

  const objectPath = `${userId}/avatar.${extension}`;
  const previous = await supabaseAdmin
    .from("profiles")
    .select("avatar_url")
    .eq("id", userId)
    .maybeSingle();
  if (previous.error) {
    console.error("Unable to load existing avatar path:", previous.error);
    return NextResponse.json(
      { error: "Unable to prepare profile photo upload." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const { error: uploadError } = await supabaseAdmin.storage
    .from(avatarBucket)
    .upload(objectPath, fileBytes, {
      contentType: detectedMimeType,
      upsert: true,
      cacheControl: "3600",
    });
  if (uploadError) {
    console.error("Unable to upload private profile avatar:", uploadError);
    return NextResponse.json(
      { error: "Profile photo upload failed. Your current avatar is unchanged." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const { data: savedProfile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .upsert(
      {
        id: userId,
        avatar_url: objectPath,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    )
    .select("avatar_url")
    .single();
  if (profileError || !savedProfile) {
    console.error("Unable to save uploaded profile avatar path:", profileError);
    if (previous.data?.avatar_url !== objectPath) {
      const { error: rollbackError } = await supabaseAdmin.storage
        .from(avatarBucket)
        .remove([objectPath]);
      if (rollbackError) {
        console.error("Unable to roll back uploaded profile avatar:", rollbackError);
      }
    }
    return NextResponse.json(
      { error: "Unable to save your profile photo." },
      { status: 500, headers: profileResponseHeaders },
    );
  }

  const oldPath = previous.data?.avatar_url;
  if (
    oldPath &&
    oldPath !== objectPath &&
    oldPath.startsWith(`${userId}/`) &&
    /^.+\/avatar\.(jpg|png|webp)$/.test(oldPath)
  ) {
    const { error } = await supabaseAdmin.storage.from(avatarBucket).remove([oldPath]);
    if (error) console.error("Unable to remove replaced profile avatar:", error);
  }

  const { data: signedAvatar, error: signedUrlError } =
    await supabaseAdmin.storage
      .from(avatarBucket)
      .createSignedUrl(objectPath, 60 * 60);
  if (signedUrlError) {
    console.error("Unable to create signed profile avatar URL:", signedUrlError);
    return NextResponse.json(
      {
        path: objectPath,
        avatarUrl: null,
        warning: "Your photo was saved but could not be displayed yet.",
      },
      { headers: profileResponseHeaders },
    );
  }

  return NextResponse.json(
    { path: objectPath, avatarUrl: signedAvatar.signedUrl },
    { headers: profileResponseHeaders },
  );
}
