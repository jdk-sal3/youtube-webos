/**
 * Pure picture-size / aspect-ratio helpers for the YouTube TV player.
 *
 * Modes
 * -----
 * Original  Default. Leave the player untouched (YouTube's own layout).
 * Fit       Show the entire encoded frame (object-fit: contain). For a
 *           typical 4:3 or 16:9 upload this matches Original. Useful as a
 *           reset if the player used a different object-fit.
 * Stretch   Fill the 16:9 screen, allowing distortion.
 * Zoom      Fill the 16:9 screen, keep the picture's aspect ratio, crop overflow.
 *
 * Two layouts have to be handled:
 *
 * 1. Native non-16:9 stream (videoWidth/videoHeight e.g. ~4:3 or ~21:9).
 *    If the <video> element already fills the 16:9 player, object-fit
 *    fill/cover/contain is enough. If YouTube instead sized the element
 *    itself to the video's aspect (a 4:3 box centred in the player),
 *    object-fit cannot help and a CSS transform is used:
 *      4:3 / pillarbox  → Stretch = scaleX(screen/video), Zoom = scale(...)
 *      21:9 / letterbox → Stretch = scaleY(video/screen), Zoom = scale(...)
 *
 * 2. 4:3 content burned into a 16:9 frame (pillarbox bars encoded in the
 *    picture). videoWidth/videoHeight is already ~16:9, so object-fit is a
 *    no-op. Stretch uses scaleX(4/3) and Zoom uses scale(4/3), which
 *    expands assumed 4:3 content to the 16:9 screen. This is the common
 *    "old movie uploaded as 16:9 with side bars" case. Fit is a no-op
 *    beyond forcing contain.
 *
 * Encoded-aspect classification uses a loose epsilon so 1.33–1.37 (4:3 /
 * Academy) and 1.78–1.85 (16:9 / "flat") group correctly. Shorts (9:16)
 * classify as native-narrow; the runtime skips them so this module is
 * never applied there.
 */

export const ASPECT_RATIO_MODES = [
  'original',
  'fit',
  'stretch',
  'zoom'
] as const;

export type AspectRatioMode = (typeof ASPECT_RATIO_MODES)[number];

export const ASPECT_RATIO_MODE_LABELS: Record<AspectRatioMode, string> = {
  original: 'Original',
  fit: 'Fit',
  stretch: 'Stretch',
  zoom: 'Zoom'
};

export const DEFAULT_ASPECT_RATIO_MODE: AspectRatioMode = 'original';

/** Typical TV / YouTube player frame. */
export const SCREEN_ASPECT = 16 / 9;

/**
 * Assumed picture aspect inside a 16:9 frame that has baked-in pillarbox
 * bars (old 4:3 movies re-encoded as 16:9).
 */
export const BAKED_PILLARBOX_ASPECT = 4 / 3;

/** scale factor to expand 4:3 content to a 16:9 frame: (16/9) / (4/3) = 4/3. */
export const BAKED_PILLARBOX_SCALE = SCREEN_ASPECT / BAKED_PILLARBOX_ASPECT;

/**
 * Tolerance when comparing aspect ratios (covers 4:3 vs 1.37 Academy, 16:9
 * vs 1.85, and slight sample-size rounding).
 */
export const ASPECT_EPSILON = 0.05;

export type VideoLayoutKind =
  | 'native-narrow'
  | 'native-wide'
  | 'matches-screen';

export interface AspectAdjustInput {
  mode: AspectRatioMode;
  videoWidth: number;
  videoHeight: number;
  /** Laid-out element width, if known. 0 / omitted → treat as unknown. */
  elementWidth?: number;
  /** Laid-out element height, if known. 0 / omitted → treat as unknown. */
  elementHeight?: number;
  screenAspect?: number;
  /** Content aspect assumed for baked-in pillarbox (default 4/3). */
  bakedContentAspect?: number;
}

export interface AspectAdjustStyle {
  /** CSS object-fit, or '' to leave unset. */
  objectFit: '' | 'contain' | 'fill' | 'cover';
  /** CSS transform, or '' to leave unset. */
  transform: string;
  /** Force the <video> box to 100% × 100% of its parent. */
  fillPlayer: boolean;
  /** Clip overflow on a 16:9 ancestor (needed for Zoom / baked Stretch). */
  clipOverflow: boolean;
}

const UNCHANGED: AspectAdjustStyle = {
  objectFit: '',
  transform: '',
  fillPlayer: false,
  clipOverflow: false
};

export function isAspectRatioMode(value: unknown): value is AspectRatioMode {
  return (
    typeof value === 'string' &&
    (ASPECT_RATIO_MODES as readonly string[]).includes(value)
  );
}

export function cycleAspectRatioMode(current: unknown): AspectRatioMode {
  const index = ASPECT_RATIO_MODES.indexOf(current as AspectRatioMode);
  const nextIndex = index === -1 ? 0 : (index + 1) % ASPECT_RATIO_MODES.length;
  return ASPECT_RATIO_MODES[nextIndex] ?? DEFAULT_ASPECT_RATIO_MODE;
}

export function classifyVideoLayout(
  videoWidth: number,
  videoHeight: number,
  screenAspect: number = SCREEN_ASPECT
): VideoLayoutKind {
  if (!(videoWidth > 0 && videoHeight > 0 && screenAspect > 0)) {
    return 'matches-screen';
  }

  const aspect = videoWidth / videoHeight;
  if (aspect < screenAspect - ASPECT_EPSILON) return 'native-narrow';
  if (aspect > screenAspect + ASPECT_EPSILON) return 'native-wide';
  return 'matches-screen';
}

/** Stable CSS number (trim binary floating-point noise). */
export function formatCssNumber(value: number): string {
  const rounded = Math.round(value * 1e6) / 1e6;
  return String(rounded);
}

function scaleX(factor: number): string {
  return `scaleX(${formatCssNumber(factor)})`;
}

function scaleY(factor: number): string {
  return `scaleY(${formatCssNumber(factor)})`;
}

function scaleBoth(factor: number): string {
  return `scale(${formatCssNumber(factor)})`;
}

/**
 * Scale factor and axis needed to make `contentAspect` fill `screenAspect`.
 * Pillarbox (narrower) expands on X; letterbox (wider) expands on Y.
 */
export function scaleToFill(
  contentAspect: number,
  screenAspect: number = SCREEN_ASPECT
): { axis: 'x' | 'y'; factor: number } {
  if (contentAspect <= 0 || screenAspect <= 0) {
    return { axis: 'x', factor: 1 };
  }
  if (contentAspect < screenAspect) {
    return { axis: 'x', factor: screenAspect / contentAspect };
  }
  return { axis: 'y', factor: contentAspect / screenAspect };
}

function transformForMode(
  mode: 'stretch' | 'zoom',
  contentAspect: number,
  screenAspect: number
): string {
  const { axis, factor } = scaleToFill(contentAspect, screenAspect);
  if (factor <= 1 + ASPECT_EPSILON / 4) return '';
  if (mode === 'zoom') return scaleBoth(factor);
  return axis === 'x' ? scaleX(factor) : scaleY(factor);
}

function elementLooksLikeScreen(
  elementWidth: number | undefined,
  elementHeight: number | undefined,
  screenAspect: number
): boolean | null {
  if (
    !(elementWidth && elementHeight && elementWidth > 0 && elementHeight > 0)
  ) {
    return null;
  }
  const aspect = elementWidth / elementHeight;
  return Math.abs(aspect - screenAspect) <= ASPECT_EPSILON;
}

export function computeAspectAdjustStyle(
  input: AspectAdjustInput
): AspectAdjustStyle {
  const mode = input.mode;
  if (mode === 'original') return { ...UNCHANGED };

  const screenAspect = input.screenAspect ?? SCREEN_ASPECT;
  const bakedContentAspect = input.bakedContentAspect ?? BAKED_PILLARBOX_ASPECT;
  const kind = classifyVideoLayout(
    input.videoWidth,
    input.videoHeight,
    screenAspect
  );

  // Encoded frame already ~16:9: object-fit cannot remove baked-in bars.
  if (kind === 'matches-screen') {
    if (mode === 'fit') {
      return {
        objectFit: 'contain',
        transform: '',
        fillPlayer: true,
        clipOverflow: false
      };
    }

    const transform = transformForMode(mode, bakedContentAspect, screenAspect);
    return {
      objectFit: '',
      transform,
      fillPlayer: false,
      clipOverflow: transform !== ''
    };
  }

  // Native 4:3 / 21:9 / 9:16 / etc.
  const elementIsScreen = elementLooksLikeScreen(
    input.elementWidth,
    input.elementHeight,
    screenAspect
  );

  // YouTube boxed the <video> to the picture aspect (e.g. a 4:3 element
  // centred in the 16:9 player). object-fit on that box is a no-op, so
  // use a transform instead. Unknown element size defaults to object-fit
  // (the more common "element fills the player" layout).
  if (elementIsScreen === false) {
    if (mode === 'fit') {
      return {
        objectFit: 'contain',
        transform: '',
        fillPlayer: false,
        clipOverflow: false
      };
    }

    const videoAspect = input.videoWidth / input.videoHeight;
    const transform = transformForMode(mode, videoAspect, screenAspect);
    return {
      objectFit: '',
      transform,
      fillPlayer: false,
      clipOverflow: transform !== ''
    };
  }

  switch (mode) {
    case 'fit':
      return {
        objectFit: 'contain',
        transform: '',
        fillPlayer: true,
        clipOverflow: false
      };
    case 'stretch':
      return {
        objectFit: 'fill',
        transform: '',
        fillPlayer: true,
        clipOverflow: false
      };
    case 'zoom':
      return {
        objectFit: 'cover',
        transform: '',
        fillPlayer: true,
        clipOverflow: true
      };
  }
}
