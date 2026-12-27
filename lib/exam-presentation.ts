const phoneViewportQuery =
  "(max-width: 720px), (max-width: 1024px) and (max-height: 480px) and (orientation: landscape) and (pointer: coarse)";

export type ExamPresentationResult = {
  isPhoneViewport: boolean;
  fullscreen: boolean;
  orientationLocked: boolean;
};

async function requestFullscreen(target: HTMLElement) {
  if (typeof target.requestFullscreen !== "function") return false;

  try {
    await target.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

async function lockLandscape() {
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (orientation: "landscape") => Promise<void>;
  };
  if (typeof orientation?.lock !== "function") return false;

  try {
    await orientation.lock("landscape");
    return true;
  } catch {
    return false;
  }
}

export async function requestExamPresentation(
  target: HTMLElement,
  mobileOnly = false,
): Promise<ExamPresentationResult> {
  const isPhoneViewport = window.matchMedia(phoneViewportQuery).matches;
  if (mobileOnly && !isPhoneViewport) {
    return {
      isPhoneViewport,
      fullscreen: false,
      orientationLocked: false,
    };
  }

  const fullscreen = await requestFullscreen(target);
  const orientationLocked = isPhoneViewport ? await lockLandscape() : false;

  return { isPhoneViewport, fullscreen, orientationLocked };
}

export function unlockExamOrientation() {
  const orientation = screen.orientation;
  if (typeof orientation?.unlock !== "function") return;

  try {
    orientation.unlock();
  } catch {
    return;
  }
}

export function isPhonePortraitViewport() {
  return window.matchMedia("(max-width: 720px) and (orientation: portrait)")
    .matches;
}
