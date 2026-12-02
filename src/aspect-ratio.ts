import { configAddChangeListener, configRead } from './config.js';
import {
  BAKED_PILLARBOX_ASPECT,
  computeAspectAdjustStyle,
  classifyVideoLayout,
  isAspectRatioMode,
  toCssTransform,
  measureContentAspect,
  DEFAULT_ASPECT_RATIO_MODE,
  type AspectAdjustStyle,
  type AspectRatioMode
} from './aspect-ratio-core';
import { getPlayerManager } from './player_api';
import type { YTPlayer } from './player_api';
import './aspect-ratio.css';

const VIDEO_CLASS = 'ytaf-aspect-adjust';
const TRANSFORM_CLASS = 'ytaf-aspect-transform';
const LAYOUT_CLASS = 'ytaf-aspect-layout';
const CLIP_CLASS = 'ytaf-aspect-clip';
const WATCH_SELECTOR = 'ytlr-watch-default, ytlr-watch';
const PREVIEW_ANCESTOR_SELECTOR = [
  'ytlr-tile-renderer',
  'ytlr-video-preview',
  'ytlr-thumbnail',
  'ytlr-thumbnail-renderer'
].join(', ');

const appliedVideos = new Set<HTMLVideoElement>();
const hookedVideos = new WeakSet<HTMLVideoElement>();

/**
 * Picture aspect measured from a video's thumbnail frames, per video ID.
 * `null` = measurement failed (fall back to the 4:3 assumption).
 */
const contentAspectCache = new Map<string, number | null>();
const contentAspectPending = new Set<string>();

export function getAspectRatioMode(): AspectRatioMode {
  const value = configRead('aspectRatioMode');
  return isAspectRatioMode(value) ? value : DEFAULT_ASPECT_RATIO_MODE;
}

function getYTPlayer(video: HTMLVideoElement): YTPlayer | null {
  const player = video.closest('.html5-video-player');
  return player instanceof HTMLElement ? (player as YTPlayer) : null;
}

function isPreviewOrThumbnail(video: HTMLVideoElement): boolean {
  if (video.closest(PREVIEW_ANCESTOR_SELECTOR)) return true;

  const player = getYTPlayer(video);
  return typeof player?.isInline === 'function' && player.isInline();
}

function isShortsVideo(video: HTMLVideoElement): boolean {
  if (video.closest('.WEB_PAGE_TYPE_SHORTS')) return true;
  if (document.body.classList.contains('WEB_PAGE_TYPE_SHORTS')) return true;

  const player = getYTPlayer(video);
  return (
    typeof player?.getVideoStats === 'function' &&
    player.getVideoStats()?.el === 'shortspage'
  );
}

function isMainWatchVideo(video: HTMLVideoElement): boolean {
  if (isPreviewOrThumbnail(video) || isShortsVideo(video)) return false;
  if (video.closest(WATCH_SELECTOR)) return true;
  if (video.closest('ytlr-player')) return true;
  return (
    video.classList.contains('html5-main-video') &&
    getScreenSize().width >= 1280
  );
}

/** The screen-sized box the player lays the video out in. */
function getScreenBox(video: HTMLVideoElement): HTMLElement | null {
  const box = video.closest('ytlr-player');
  return box instanceof HTMLElement ? box : null;
}

function getScreenSize(video?: HTMLVideoElement) {
  const box = video ? getScreenBox(video) : null;
  if (box && box.clientWidth > 0 && box.clientHeight > 0) {
    return { width: box.clientWidth, height: box.clientHeight };
  }
  return { width: window.innerWidth, height: window.innerHeight };
}

function clearVideoStyle(video: HTMLVideoElement) {
  video.classList.remove(VIDEO_CLASS, TRANSFORM_CLASS, LAYOUT_CLASS);
  for (const name of ['transform', 'width', 'height', 'left', 'top']) {
    video.style.removeProperty('--ytaf-aspect-' + name);
  }
  getScreenBox(video)?.classList.remove(CLIP_CLASS);
}

function px(value: number): string {
  return value + 'px';
}

/**
 * Measure the element's untransformed layout box relative to the screen box.
 * Must be called with our own styling removed.
 */
function measureElement(video: HTMLVideoElement) {
  const screen = getScreenSize(video);
  const box = getScreenBox(video);
  const origin = box?.getBoundingClientRect();
  const rect = video.getBoundingClientRect();
  return {
    screenWidth: screen.width,
    screenHeight: screen.height,
    elementWidth: rect.width,
    elementHeight: rect.height,
    elementCenterX: rect.left + rect.width / 2 - (origin?.left ?? 0),
    elementCenterY: rect.top + rect.height / 2 - (origin?.top ?? 0)
  };
}

function applyStyleToVideo(video: HTMLVideoElement, style: AspectAdjustStyle) {
  if (!style.active) return;

  video.classList.add(VIDEO_CLASS);
  if (style.method === 'layout') {
    video.classList.add(LAYOUT_CLASS);
    video.style.setProperty('--ytaf-aspect-width', px(style.box.width));
    video.style.setProperty('--ytaf-aspect-height', px(style.box.height));
    video.style.setProperty('--ytaf-aspect-left', px(style.box.left));
    video.style.setProperty('--ytaf-aspect-top', px(style.box.top));
  } else {
    video.classList.add(TRANSFORM_CLASS);
    video.style.setProperty('--ytaf-aspect-transform', toCssTransform(style));
  }

  getScreenBox(video)?.classList.add(CLIP_CLASS);
}

/**
 * Ask the TV to fill the video window without keeping the source aspect
 * ratio (NetCast "full"). LG only honours the first call per app run, and
 * the default ("original") letterboxes any non-uniform stretch away.
 */
let fullAspectRequested = false;
function ensureFullAspectFill() {
  if (fullAspectRequested) return;
  fullAspectRequested = true;
  try {
    const fn = (window as unknown as Record<string, unknown>)[
      'NetCastSetDefaultAspectRatio'
    ];
    if (typeof fn === 'function') {
      const result = (fn as (mode: string) => unknown)('full');
      console.info(
        '[aspect-ratio] NetCastSetDefaultAspectRatio(full):',
        result
      );
    } else {
      console.warn('[aspect-ratio] NetCastSetDefaultAspectRatio unavailable');
    }
  } catch (e) {
    console.warn('[aspect-ratio] NetCastSetDefaultAspectRatio failed:', e);
  }
}

/** Load a thumbnail frame into pixel data (same-origin-safe via CORS). */
function loadFrame(url: string) {
  return new Promise<ImageData | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 8000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, canvas.width, canvas.height));
      } catch (e) {
        console.warn('[aspect-ratio] could not read thumbnail:', e);
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Measure the visible picture's aspect (bars excluded) from the video's
 * three auto-generated 4:3-padded frames. The hardware video itself cannot
 * be read back, but its thumbnails show the same baked-in bars.
 */
async function detectContentAspect(videoId: string): Promise<number | null> {
  const frames: ImageData[] = [];
  for (const name of ['hq1', 'hq2', 'hq3']) {
    // eslint-disable-next-line no-await-in-loop -- tiny, keep requests sequential
    const frame = await loadFrame(
      `https://i.ytimg.com/vi/${videoId}/${name}.jpg`
    );
    if (frame) frames.push(frame);
  }
  const first = frames[0];
  if (!first) return null;

  const frameHeight = Math.round((first.width * 9) / 16);
  const frameTop = Math.round((first.height - frameHeight) / 2);
  return measureContentAspect(frames, { frameTop, frameHeight });
}

function requestContentAspect(videoId: string) {
  if (contentAspectCache.has(videoId) || contentAspectPending.has(videoId)) {
    return;
  }

  contentAspectPending.add(videoId);
  detectContentAspect(videoId)
    .catch((e: unknown) => {
      console.warn('[aspect-ratio] detection failed:', e);
      return null;
    })
    .then((aspect) => {
      console.info('[aspect-ratio] picture aspect for', videoId, aspect);
      contentAspectCache.set(videoId, aspect);
      contentAspectPending.delete(videoId);
      applyAspectRatioMode();
    });
}

function styleForVideo(
  video: HTMLVideoElement,
  mode: AspectRatioMode
): AspectAdjustStyle {
  const base = {
    mode,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    ...measureElement(video)
  };

  const isBarCase =
    mode !== 'fit' &&
    classifyVideoLayout(base.videoWidth, base.videoHeight) === 'matches-screen';
  if (!isBarCase) return computeAspectAdjustStyle(base);

  const videoId = getYTPlayer(video)?.getVideoData?.()?.video_id;
  if (!videoId) {
    return computeAspectAdjustStyle({
      ...base,
      contentAspect: BAKED_PILLARBOX_ASPECT
    });
  }

  if (!contentAspectCache.has(videoId)) {
    requestContentAspect(videoId);
    // Until measured, leave the picture alone rather than guess.
    return computeAspectAdjustStyle({ ...base, mode: 'fit' });
  }

  const measured = contentAspectCache.get(videoId);
  return computeAspectAdjustStyle({
    ...base,
    contentAspect: measured ?? BAKED_PILLARBOX_ASPECT
  });
}

function hookVideoEvents(video: HTMLVideoElement) {
  if (hookedVideos.has(video)) return;
  hookedVideos.add(video);

  const handler = () => applyToVideo(video);
  for (const name of ['loadedmetadata', 'loadeddata', 'resize', 'emptied']) {
    video.addEventListener(name, handler);
  }
}

function applyToVideo(video: HTMLVideoElement) {
  if (!video.isConnected) {
    clearVideoStyle(video);
    appliedVideos.delete(video);
    return;
  }

  hookVideoEvents(video);

  // Measure YouTube's own layout, not ours.
  clearVideoStyle(video);

  const mode = getAspectRatioMode();
  if (mode === DEFAULT_ASPECT_RATIO_MODE || !isMainWatchVideo(video)) {
    appliedVideos.delete(video);
    return;
  }

  ensureFullAspectFill();
  applyStyleToVideo(video, styleForVideo(video, mode));
  appliedVideos.add(video);
}

export function applyAspectRatioMode() {
  const seen = new Set<HTMLVideoElement>();
  for (const node of document.querySelectorAll('video')) {
    if (!(node instanceof HTMLVideoElement)) continue;
    seen.add(node);
    applyToVideo(node);
  }

  for (const video of appliedVideos) {
    if (!seen.has(video)) {
      clearVideoStyle(video);
      appliedVideos.delete(video);
    }
  }
}

function nodeContainsVideo(node: Node): boolean {
  if (node instanceof HTMLVideoElement) return true;
  return node instanceof Element && node.querySelector('video') !== null;
}

function observeDom() {
  const observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const list of [mut.addedNodes, mut.removedNodes]) {
        for (const node of list) {
          if (nodeContainsVideo(node)) {
            applyAspectRatioMode();
            return;
          }
        }
      }
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

configAddChangeListener('aspectRatioMode', () => {
  applyAspectRatioMode();
});

observeDom();
if (getAspectRatioMode() !== DEFAULT_ASPECT_RATIO_MODE) {
  // Earliest possible: LG only honours the first call of an app run.
  ensureFullAspectFill();
}
applyAspectRatioMode();

void getPlayerManager().then((manager) => {
  manager.addEventListener('newVideo', applyAspectRatioMode);
  manager.addEventListener('playbackStart', applyAspectRatioMode);
});

window.addEventListener('resize', applyAspectRatioMode);
