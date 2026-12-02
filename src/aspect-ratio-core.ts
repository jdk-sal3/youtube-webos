/**
 * Pure picture-size / aspect-ratio helpers for the YouTube TV player.
 *
 * Modes
 * -----
 * Original      Default. Leave the player untouched (YouTube's own layout).
 * Fit           Whole frame visible, aspect kept (contain on the screen).
 * Stretch       Fill the whole screen (width AND height), distorting the
 *               picture as needed so that no black bars remain.
 * Zoom          Fill the whole screen keeping the aspect ratio, cropping
 *               what overflows.
 * Stretch (alt) Same picture as Stretch but produced by resizing the video's
 *               layout box instead of a CSS transform. Kept as a fallback
 *               while it is unclear which one the TV's video plane honours.
 *
 * webOS draws <video> on a hardware plane. Known on LG 43NANO80ASA / webOS 10:
 * a UNIFORM CSS transform scale is honoured (Zoom worked), `object-fit` is
 * not, and by default the plane keeps the source's aspect ratio inside the
 * window it is given, so a non-uniform scale / box has no visible effect.
 * The runtime therefore also asks the TV for "full" aspect handling
 * (NetCastSetDefaultAspectRatio('full') = fill the window, distort) once per
 * app run.
 *
 * Geometry
 * --------
 * Everything is computed from the element's untransformed layout box
 * (`element*`, the box YouTube sized for the stream) and the screen box:
 *   - The visible picture is that box, except for a 16:9 frame with baked-in
 *     pillarbox bars: there the picture is `contentAspect / frameAspect` of
 *     the box width (measured from thumbnails, 4:3 when unknown).
 *   - Stretch = scale each axis so the picture is exactly screen sized.
 *   - Zoom    = uniform scale so the picture covers the screen.
 *   - Fit     = uniform scale so the whole box fits the screen.
 *   Then translate so the picture centre is the screen centre.
 */

export const ASPECT_RATIO_MODES = [
  'original',
  'fit',
  'stretch',
  'zoom',
  'stretch-alt'
] as const;

export type AspectRatioMode = (typeof ASPECT_RATIO_MODES)[number];

export const ASPECT_RATIO_MODE_LABELS: Record<AspectRatioMode, string> = {
  original: 'Original',
  fit: 'Fit',
  stretch: 'Stretch',
  zoom: 'Zoom',
  'stretch-alt': 'Stretch (alt)'
};

export const DEFAULT_ASPECT_RATIO_MODE: AspectRatioMode = 'original';

/** Typical TV / YouTube player frame. */
export const SCREEN_ASPECT = 16 / 9;

/** Assumed picture aspect inside a bar-boxed 16:9 frame when unmeasured. */
export const BAKED_PILLARBOX_ASPECT = 4 / 3;

/** Tolerance when comparing aspect ratios. */
export const ASPECT_EPSILON = 0.05;

export type VideoLayoutKind =
  | 'native-narrow'
  | 'native-wide'
  | 'matches-screen';

export interface AspectAdjustInput {
  mode: AspectRatioMode;
  /** Decoded frame size. */
  videoWidth: number;
  videoHeight: number;
  /** The element's untransformed layout box, relative to the screen box. */
  elementWidth: number;
  elementHeight: number;
  elementCenterX: number;
  elementCenterY: number;
  screenWidth: number;
  screenHeight: number;
  /**
   * Aspect of the visible picture inside a ~16:9 frame (e.g. 4/3 when the
   * frame has baked pillarbox bars). Defaults to 4/3 when omitted.
   */
  contentAspect?: number;
}

export interface AspectAdjustStyle {
  /** False when the player must be left untouched. */
  active: boolean;
  /** How the result is applied. */
  method: 'transform' | 'layout';
  /** Scale factors about the element centre (transform method). */
  scaleX: number;
  scaleY: number;
  /** Pixels to move the element centre onto the screen centre. */
  translateX: number;
  translateY: number;
  /** Box to lay the element out with (layout method), screen relative. */
  box: { width: number; height: number; left: number; top: number };
}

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
  return String(Math.round(value * 1e6) / 1e6);
}

/** CSS transform for a computed style (transform method). */
export function toCssTransform(style: AspectAdjustStyle): string {
  return (
    `translate(${formatCssNumber(style.translateX)}px, ` +
    `${formatCssNumber(style.translateY)}px) ` +
    `scale(${formatCssNumber(style.scaleX)}, ${formatCssNumber(style.scaleY)})`
  );
}

function inactive(): AspectAdjustStyle {
  return {
    active: false,
    method: 'transform',
    scaleX: 1,
    scaleY: 1,
    translateX: 0,
    translateY: 0,
    box: { width: 0, height: 0, left: 0, top: 0 }
  };
}

/** Fraction of the element box width the visible picture occupies. */
export function pictureWidthFraction(
  videoWidth: number,
  videoHeight: number,
  contentAspect: number | undefined
): number {
  if (!(videoWidth > 0 && videoHeight > 0)) return 1;
  if (classifyVideoLayout(videoWidth, videoHeight) !== 'matches-screen') {
    return 1;
  }
  const content = contentAspect ?? BAKED_PILLARBOX_ASPECT;
  const frame = videoWidth / videoHeight;
  if (!(content > 0) || content >= frame - ASPECT_EPSILON) return 1;
  return content / frame;
}

export function computeAspectAdjustStyle(
  input: AspectAdjustInput
): AspectAdjustStyle {
  const { mode, elementWidth, elementHeight, screenWidth, screenHeight } =
    input;
  if (mode === 'original') return inactive();
  if (!(elementWidth > 0 && elementHeight > 0)) return inactive();
  if (!(screenWidth > 0 && screenHeight > 0)) return inactive();

  const fraction =
    mode === 'fit'
      ? 1
      : pictureWidthFraction(
          input.videoWidth,
          input.videoHeight,
          input.contentAspect
        );
  const pictureWidth = elementWidth * fraction;

  let scaleX: number;
  let scaleY: number;
  if (mode === 'fit') {
    scaleX = scaleY = Math.min(
      screenWidth / elementWidth,
      screenHeight / elementHeight
    );
  } else if (mode === 'zoom') {
    scaleX = scaleY = Math.max(
      screenWidth / pictureWidth,
      screenHeight / elementHeight
    );
  } else {
    scaleX = screenWidth / pictureWidth;
    scaleY = screenHeight / elementHeight;
  }

  const translateX = screenWidth / 2 - input.elementCenterX;
  const translateY = screenHeight / 2 - input.elementCenterY;

  const width = Math.round(elementWidth * scaleX);
  const height = Math.round(elementHeight * scaleY);
  const identity =
    Math.abs(scaleX - 1) < 1e-4 &&
    Math.abs(scaleY - 1) < 1e-4 &&
    Math.abs(translateX) < 0.5 &&
    Math.abs(translateY) < 0.5;
  if (identity) return inactive();

  return {
    active: true,
    method: mode === 'stretch-alt' ? 'layout' : 'transform',
    scaleX,
    scaleY,
    translateX,
    translateY,
    box: {
      width,
      height,
      left: Math.round((screenWidth - width) / 2),
      top: Math.round((screenHeight - height) / 2)
    }
  };
}

/**
 * Find the visible picture's aspect ratio inside a frame with baked-in
 * pillarbox bars, from sampled frames (RGBA, e.g. video thumbnails).
 *
 * `frameHeight` rows starting at `frameTop` hold the 16:9 frame; anything
 * above/below is outside it (YouTube pads its 16:9 thumbnails into 4:3).
 * Bars are the columns that stay dark in EVERY sample. Returns
 * `screenAspect` (no bars) or the picture aspect, or null when the samples
 * are unusable.
 */
export interface SampledFrame {
  width: number;
  height: number;
  /** RGBA bytes. */
  data: ArrayLike<number>;
}

export function measureContentAspect(
  frames: SampledFrame[],
  options: {
    frameTop: number;
    frameHeight: number;
    brightness?: number;
    screenAspect?: number;
  }
): number | null {
  const screen = options.screenAspect ?? SCREEN_ASPECT;
  const threshold = options.brightness ?? 40;
  if (frames.length === 0) return null;

  const first = frames[0];
  if (!first) return null;
  const width = first.width;
  const { frameTop, frameHeight } = options;
  if (!(width > 0 && frameHeight > 0)) return null;

  const colMax = new Array<number>(width).fill(0);
  for (const frame of frames) {
    if (frame.width !== width || frame.height < frameTop + frameHeight) {
      return null;
    }
    for (let y = frameTop; y < frameTop + frameHeight; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const lum = Math.max(
          frame.data[i] ?? 0,
          frame.data[i + 1] ?? 0,
          frame.data[i + 2] ?? 0
        );
        if (lum > (colMax[x] ?? 0)) colMax[x] = lum;
      }
    }
  }

  let left = 0;
  while (left < width && (colMax[left] ?? 0) <= threshold) left++;
  let right = width - 1;
  while (right >= 0 && (colMax[right] ?? 0) <= threshold) right--;
  // Entirely dark: cannot tell.
  if (right <= left) return null;

  // Bars are symmetric; trust the smaller one (dark scene edges lie).
  const bar = Math.min(left, width - 1 - right);
  const contentWidth = width - 2 * bar;
  const aspect = contentWidth / frameHeight;
  if (aspect >= screen - ASPECT_EPSILON) return screen;
  if (aspect < 1) return null;
  return aspect;
}
