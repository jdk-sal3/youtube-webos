/**
 * Pure picture-size / aspect-ratio helpers for the YouTube TV player.
 *
 * Modes
 * -----
 * Original  Default. Leave the player untouched (YouTube's own layout).
 * Fit       Show the entire frame (object-fit: contain in a full-screen box).
 * Stretch   Fill the whole screen (width AND height), distorting the
 *           picture as needed so that no black bars remain.
 * Zoom      Fill the whole screen keeping the picture's aspect ratio and
 *           cropping whatever overflows.
 *
 * Why layout instead of CSS transforms
 * ------------------------------------
 * On webOS the <video> is rendered on a hardware plane. The plane follows
 * the element's *layout box* (width / height / left / top, as YouTube itself
 * drives them) but ignores CSS `transform`. So every mode is expressed as a
 * box centred on the screen, sized as a multiple of the screen
 * (`widthScale` x `heightScale`), plus an `object-fit` value.
 *
 * Two kinds of source have to be handled:
 *
 * 1. Native non-16:9 stream (videoWidth/videoHeight e.g. 4:3 or 21:9).
 *    Stretch = the screen-sized box with object-fit: fill.
 *    Zoom    = a box with the stream's aspect ratio that covers the screen.
 *
 * 2. A picture burned into a 16:9 frame with baked-in pillarbox bars (the
 *    common "old movie uploaded as 16:9" case). videoWidth/videoHeight are
 *    ~16:9, so only the visible picture can be enlarged, which needs the
 *    picture's own aspect (`contentAspect`). The runtime measures it from
 *    the video's thumbnail frames; it defaults to 4:3 when unknown.
 *    Stretch = box (screen / content) wide, one screen high, object-fit: fill.
 *    Zoom    = uniformly (screen / content) larger box.
 *    If the measured picture already fills the frame (no bars) nothing is
 *    enlarged.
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
  videoWidth: number;
  videoHeight: number;
  screenAspect?: number;
  /**
   * Aspect of the visible picture inside a ~16:9 frame (e.g. 4/3 when the
   * frame has baked pillarbox bars). Defaults to 4/3 when omitted.
   */
  contentAspect?: number;
}

export interface AspectAdjustStyle {
  /** False when the player must be left untouched. */
  active: boolean;
  /** CSS object-fit for the <video>. */
  objectFit: 'contain' | 'fill' | 'cover';
  /** Box width as a multiple of the screen width (centred). */
  widthScale: number;
  /** Box height as a multiple of the screen height (centred). */
  heightScale: number;
  /** The box overflows the screen, so ancestors should clip. */
  clipOverflow: boolean;
}

const UNCHANGED: AspectAdjustStyle = {
  active: false,
  objectFit: 'contain',
  widthScale: 1,
  heightScale: 1,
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
  return String(Math.round(value * 1e6) / 1e6);
}

function boxed(
  objectFit: AspectAdjustStyle['objectFit'],
  widthScale: number,
  heightScale: number
): AspectAdjustStyle {
  return {
    active: true,
    objectFit,
    widthScale,
    heightScale,
    clipOverflow: widthScale > 1 + 1e-6 || heightScale > 1 + 1e-6
  };
}

export function computeAspectAdjustStyle(
  input: AspectAdjustInput
): AspectAdjustStyle {
  const { mode } = input;
  if (mode === 'original') return { ...UNCHANGED };

  const screen = input.screenAspect ?? SCREEN_ASPECT;
  if (mode === 'fit') return boxed('contain', 1, 1);

  const kind = classifyVideoLayout(input.videoWidth, input.videoHeight, screen);

  if (kind === 'matches-screen') {
    const content = input.contentAspect ?? BAKED_PILLARBOX_ASPECT;
    // No usable bars (picture already fills the frame / bad measurement).
    if (!(content > 0) || content >= screen - ASPECT_EPSILON) {
      return boxed('contain', 1, 1);
    }
    const scale = screen / content;
    return mode === 'stretch'
      ? boxed('fill', scale, 1)
      : boxed('fill', scale, scale);
  }

  if (mode === 'stretch') return boxed('fill', 1, 1);

  // Zoom a native stream: cover the screen with the stream's own aspect.
  const aspect = input.videoWidth / input.videoHeight;
  return kind === 'native-narrow'
    ? boxed('cover', 1, screen / aspect)
    : boxed('cover', aspect / screen, 1);
}

/** Pixel box (relative to a screen of the given size) for a style. */
export function computeBoxPixels(
  style: AspectAdjustStyle,
  screenWidth: number,
  screenHeight: number
): { width: number; height: number; left: number; top: number } {
  const width = Math.round(screenWidth * style.widthScale);
  const height = Math.round(screenHeight * style.heightScale);
  return {
    width,
    height,
    left: Math.round((screenWidth - width) / 2),
    top: Math.round((screenHeight - height) / 2)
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
