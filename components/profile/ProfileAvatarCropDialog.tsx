"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { motion } from "framer-motion";
import Image from "next/image";
import {
  modalBackdropMotionProps,
  modalPanelMotionProps,
} from "@/lib/spatial-motion";

const maxCropViewportSize = 280;
const maxAvatarSizeBytes = 2 * 1024 * 1024;
const outputSizes = [512, 384, 256, 192];
const outputQualities = [0.9, 0.8, 0.7, 0.6, 0.5];

type Props = {
  previewUrl: string;
  uploading: boolean;
  uploadError: string;
  onCancel: () => void;
  onSave: (file: File) => Promise<boolean>;
};

function clampOffset(
  offset: number,
  imageSize: number,
  zoom: number,
  viewportSize: number,
) {
  const scaledSize = imageSize * zoom;
  const maximumOffset = Math.max(0, (scaledSize - viewportSize) / 2);
  return Math.min(maximumOffset, Math.max(-maximumOffset, offset));
}

function createBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", quality);
  });
}

export default function ProfileAvatarCropDialog({
  previewUrl,
  uploading,
  uploadError,
  onCancel,
  onSave,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const cropAreaRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [viewportSize, setViewportSize] = useState(maxCropViewportSize);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const cropArea = cropAreaRef.current;
    if (!cropArea) return;
    const observer = new ResizeObserver(() => {
      setViewportSize(cropArea.clientWidth);
    });
    observer.observe(cropArea);
    setViewportSize(cropArea.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !uploading && !processing) {
        onCancel();
      }
      if (event.key !== "Tab") return;
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled])',
      );
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    dialogRef.current
      ?.querySelector<HTMLButtonElement>("[data-crop-cancel]")
      ?.focus();
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onCancel, processing, uploading]);

  const baseScale =
    imageSize.width > 0 && imageSize.height > 0
      ? viewportSize / Math.min(imageSize.width, imageSize.height)
      : 1;
  const imageWidth = imageSize.width * baseScale;
  const imageHeight = imageSize.height * baseScale;

  function moveCrop(event: PointerEvent<HTMLDivElement>) {
    const drag = dragStartRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({
      x: clampOffset(
        drag.offsetX + event.clientX - drag.x,
        imageWidth,
        zoom,
        viewportSize,
      ),
      y: clampOffset(
        drag.offsetY + event.clientY - drag.y,
        imageHeight,
        zoom,
        viewportSize,
      ),
    });
  }

  async function saveCrop() {
    const image = imageRef.current;
    if (!image || !image.naturalWidth || !image.naturalHeight) {
      setError("The selected image could not be read. Please choose it again.");
      return;
    }

    setProcessing(true);
    setError("");
    try {
      const sourceSide = Math.min(image.naturalWidth, image.naturalHeight) / zoom;
      const centerX =
        image.naturalWidth / 2 - offset.x / (baseScale * zoom);
      const centerY =
        image.naturalHeight / 2 - offset.y / (baseScale * zoom);
      const sourceX = Math.min(
        image.naturalWidth - sourceSide,
        Math.max(0, centerX - sourceSide / 2),
      );
      const sourceY = Math.min(
        image.naturalHeight - sourceSide,
        Math.max(0, centerY - sourceSide / 2),
      );
      const canvas = document.createElement("canvas");

      for (const size of outputSizes) {
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image processing is unavailable.");
        context.drawImage(
          image,
          sourceX,
          sourceY,
          sourceSide,
          sourceSide,
          0,
          0,
          size,
          size,
        );

        for (const quality of outputQualities) {
          const blob = await createBlob(canvas, quality);
          if (!blob) throw new Error("The cropped image could not be generated.");
          if (blob.size <= maxAvatarSizeBytes) {
            const croppedFile = new File([blob], "profile-avatar.jpg", {
              type: "image/jpeg",
              lastModified: Date.now(),
            });
            const saved = await onSave(croppedFile);
            if (saved) return;
            return;
          }
        }
      }

      throw new Error(
        "The cropped image could not be compressed below the 2 MB upload limit.",
      );
    } catch (cropError) {
      setError(
        cropError instanceof Error
          ? cropError.message
          : "Unable to process this image. Please try another photo.",
      );
    } finally {
      setProcessing(false);
    }
  }

  const busy = uploading || processing;

  return (
    <motion.div
      className="fixed inset-0 z-[120] grid place-items-center overflow-y-auto bg-slate-950/85 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
      {...modalBackdropMotionProps}
    >
      <motion.section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-crop-title"
        className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0b1220] p-5 text-white shadow-2xl sm:p-6"
        {...modalPanelMotionProps}
      >
        <h2 id="avatar-crop-title" className="text-lg font-bold">
          Edit profile picture
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          Drag to reposition, then adjust the zoom inside the square.
        </p>

        <div
          ref={cropAreaRef}
          className="mx-auto mt-5 aspect-square w-full max-w-[280px] touch-none overflow-hidden rounded-2xl border border-cyan-200/50 bg-black"
          onPointerDown={(event) => {
            if (busy || !imageSize.width) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStartRef.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              offsetX: offset.x,
              offsetY: offset.y,
            };
          }}
          onPointerMove={moveCrop}
          onPointerUp={() => {
            dragStartRef.current = null;
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
          }}
          aria-label="Square crop area. Drag the image to reposition it."
        >
          {previewUrl && (
            <Image
              ref={imageRef}
              src={previewUrl}
              alt="Selected image to crop"
              width={imageSize.width || 1}
              height={imageSize.height || 1}
              unoptimized
              draggable={false}
              onLoad={(event) => {
                setImageSize({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                });
              }}
              onError={() => setError("The selected image could not be opened.")}
              style={{
                position: "relative",
                left: "50%",
                top: "50%",
                display: "block",
                width: imageWidth,
                height: imageHeight,
                maxWidth: "none",
                transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
                transformOrigin: "center",
                pointerEvents: "none",
                userSelect: "none",
              }}
            />
          )}
        </div>

        <label className="mt-5 block text-xs font-semibold text-slate-300">
          Zoom
          <input
            className="mt-2 block w-full accent-cyan-300"
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={zoom}
            aria-label="Zoom profile picture"
            disabled={busy}
            onChange={(event) => {
              const nextZoom = Number(event.target.value);
              setZoom(nextZoom);
              setOffset((current) => ({
                x: clampOffset(current.x, imageWidth, nextZoom, viewportSize),
                y: clampOffset(current.y, imageHeight, nextZoom, viewportSize),
              }));
            }}
          />
        </label>

        {(error || uploadError) && (
          <p role="alert" className="mt-3 text-sm text-rose-200">
            {error || uploadError}
          </p>
        )}

        <div className="mt-5 flex flex-col-reverse justify-end gap-2 sm:flex-row">
          <button
            data-crop-cancel
            type="button"
            className="min-h-11 rounded-xl border border-white/10 px-4 text-sm font-semibold text-slate-200 hover:bg-white/[0.05] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-50"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="min-h-11 rounded-xl bg-cyan-400 px-4 text-sm font-bold text-slate-950 hover:bg-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50"
            onClick={() => void saveCrop()}
            disabled={busy || !imageSize.width}
          >
            {busy ? "Processing…" : "Crop & Save"}
          </button>
        </div>
      </motion.section>
    </motion.div>
  );
}
