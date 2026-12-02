import { configAddChangeListener, configRead } from './config.js';
import {
  computeAspectAdjustStyle,
  isAspectRatioMode,
  DEFAULT_ASPECT_RATIO_MODE,
  type AspectAdjustStyle,
  type AspectRatioMode
} from './aspect-ratio-core';
import { getPlayerManager, PlayerMode } from './player_api';
import type { YTPlayer } from './player_api';
import './aspect-ratio.css';

const VIDEO_CLASS = 'ytaf-aspect-adjust';
const FILL_CLASS = 'ytaf-aspect-fill-player';
const CLIP_WATCH_CLASS = 'ytaf-aspect-clip';
const CLIP_PLAYER_CLASS = 'ytaf-aspect-clip-player';
const WATCH_SELECTOR = 'ytlr-watch-default, ytlr-watch';
const PREVIEW_ANCESTOR_SELECTOR = [
  'ytlr-tile-renderer',
  'ytlr-video-preview',
  'ytlr-thumbnail',
  'ytlr-thumbnail-renderer'
].join(', ');

const appliedVideos = new Set<HTMLVideoElement>();
const clipContainers = new Set<HTMLElement>();
const videoListeners = new WeakMap<
  HTMLVideoElement,
  { evts: string[]; handler: EventListener }
>();

export function getAspectRatioMode(): AspectRatioMode {
  const value = configRead('aspectRatioMode');
  return isAspectRatioMode(value) ? value : DEFAULT_ASPECT_RATIO_MODE;
}

function isPreviewOrThumbnail(video: HTMLVideoElement): boolean {
  if (video.closest(PREVIEW_ANCESTOR_SELECTOR)) return true;

  const player = video.closest('.html5-video-player');
  if (player && typeof (player as YTPlayer).isInline === 'function') {
    if ((player as YTPlayer).isInline()) return true;
  }

  return false;
}

function isShortsVideo(video: HTMLVideoElement): boolean {
  if (video.closest('.WEB_PAGE_TYPE_SHORTS')) return true;

  const player = video.closest('.html5-video-player');
  if (player && typeof (player as YTPlayer).getVideoStats === 'function') {
    return (player as YTPlayer).getVideoStats()?.el === 'shortspage';
  }

  return false;
}

function isMainWatchVideo(video: HTMLVideoElement): boolean {
  if (isPreviewOrThumbnail(video) || isShortsVideo(video)) return false;

  if (video.closest(WATCH_SELECTOR)) return true;

  const player = video.closest('.html5-video-player');
  if (
    player &&
    typeof (player as YTPlayer).isInline === 'function' &&
    !(player as YTPlayer).isInline() &&
    video.clientWidth >= 640
  ) {
    return true;
  }

  // Full-screen-sized video that isn't a preview (covers DOM variants).
  return !player && video.clientWidth >= 1280;
}

function clearVideoStyle(video: HTMLVideoElement) {
  video.classList.remove(VIDEO_CLASS, FILL_CLASS);
  video.style.removeProperty('--ytaf-aspect-object-fit');
  video.style.removeProperty('--ytaf-aspect-transform');
}

function clearAllClipContainers() {
  for (const node of clipContainers) {
    node.classList.remove(CLIP_WATCH_CLASS, CLIP_PLAYER_CLASS);
  }
  clipContainers.clear();
}

function findWatchSurface(video: HTMLVideoElement): HTMLElement | null {
  const watch = video.closest(WATCH_SELECTOR);
  return watch instanceof HTMLElement ? watch : null;
}

function findPlayer(video: HTMLVideoElement): HTMLElement | null {
  const player = video.closest('.html5-video-player');
  return player instanceof HTMLElement ? player : null;
}

function playerLooksLikeScreen(player: HTMLElement): boolean {
  const width = player.clientWidth;
  const height = player.clientHeight;
  if (!(width > 0 && height > 0)) return false;
  const aspect = width / height;
  return Math.abs(aspect - 16 / 9) <= 0.15 && width >= 640;
}

function applyStyleToVideo(video: HTMLVideoElement, style: AspectAdjustStyle) {
  const isChanged =
    style.objectFit !== '' ||
    style.transform !== '' ||
    style.fillPlayer ||
    style.clipOverflow;

  if (!isChanged) {
    clearVideoStyle(video);
    return;
  }

  video.classList.add(VIDEO_CLASS);
  video.classList.toggle(FILL_CLASS, style.fillPlayer);
  video.style.setProperty(
    '--ytaf-aspect-object-fit',
    style.objectFit || 'contain'
  );
  video.style.setProperty('--ytaf-aspect-transform', style.transform || 'none');

  if (!style.clipOverflow) return;

  const watch = findWatchSurface(video);
  if (watch) {
    watch.classList.add(CLIP_WATCH_CLASS);
    clipContainers.add(watch);
  }

  const player = findPlayer(video);
  // Only clip the player box when it is itself ~16:9; clipping a 4:3
  // player box would hide a scale() that is meant to expand out of it.
  if (player && playerLooksLikeScreen(player)) {
    player.classList.add(CLIP_PLAYER_CLASS);
    clipContainers.add(player);
  }
}

function styleForVideo(
  video: HTMLVideoElement,
  mode: AspectRatioMode
): AspectAdjustStyle {
  return computeAspectAdjustStyle({
    mode,
    videoWidth: video.videoWidth,
    videoHeight: video.videoHeight,
    elementWidth: video.clientWidth,
    elementHeight: video.clientHeight
  });
}

function hookVideoEvents(video: HTMLVideoElement) {
  if (videoListeners.has(video)) return;

  const handler = () => {
    applyToVideo(video);
  };
  const evts = ['loadedmetadata', 'loadeddata', 'resize', 'emptied', 'play'];
  for (const name of evts) {
    video.addEventListener(name, handler);
  }
  videoListeners.set(video, { evts, handler });
}

function applyToVideo(video: HTMLVideoElement) {
  if (!video.isConnected) {
    clearVideoStyle(video);
    appliedVideos.delete(video);
    return;
  }

  hookVideoEvents(video);

  const mode = getAspectRatioMode();
  if (mode === DEFAULT_ASPECT_RATIO_MODE || !isMainWatchVideo(video)) {
    clearVideoStyle(video);
    appliedVideos.delete(video);
    return;
  }

  applyStyleToVideo(video, styleForVideo(video, mode));
  appliedVideos.add(video);
}

function collectCandidateVideos(): HTMLVideoElement[] {
  const found: HTMLVideoElement[] = [];
  const scoped = document.querySelectorAll(
    `${WATCH_SELECTOR} video, .html5-video-player video`
  );
  for (const node of scoped) {
    if (node instanceof HTMLVideoElement) found.push(node);
  }
  return found;
}

export function applyAspectRatioMode() {
  clearAllClipContainers();

  const seen = new Set<HTMLVideoElement>();
  for (const video of collectCandidateVideos()) {
    seen.add(video);
    applyToVideo(video);
  }

  for (const video of appliedVideos) {
    if (!seen.has(video) || !video.isConnected) {
      clearVideoStyle(video);
      appliedVideos.delete(video);
    }
  }

  // If the mode is Original, make sure leftover clip classes are gone
  // even if a container wasn't tracked (e.g. after a DOM swap).
  if (getAspectRatioMode() === DEFAULT_ASPECT_RATIO_MODE) {
    for (const node of document.querySelectorAll(
      `.${CLIP_WATCH_CLASS}, .${CLIP_PLAYER_CLASS}`
    )) {
      node.classList.remove(CLIP_WATCH_CLASS, CLIP_PLAYER_CLASS);
    }
    clipContainers.clear();
  }
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

function nodeContainsVideo(node: Node): boolean {
  if (node instanceof HTMLVideoElement) return true;
  return isElementNode(node) && node.querySelector('video') !== null;
}

function observeDom() {
  const observer = new MutationObserver((mutations) => {
    let relevant = false;
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (nodeContainsVideo(node)) {
          relevant = true;
          break;
        }
      }
      if (relevant) break;
      for (const node of mut.removedNodes) {
        if (nodeContainsVideo(node)) {
          relevant = true;
          break;
        }
      }
      if (relevant) break;
    }
    if (relevant) applyAspectRatioMode();
  });

  observer.observe(document.body, { childList: true, subtree: true });
}

configAddChangeListener('aspectRatioMode', () => {
  applyAspectRatioMode();
});

observeDom();
applyAspectRatioMode();

void getPlayerManager().then((manager) => {
  const reapply = () => {
    if (manager.playerMode === PlayerMode.PREVIEW) return;
    if (manager.playerMode === PlayerMode.SHORTS) {
      // Make sure a leftover watch-page adjustment isn't left on a Short.
      applyAspectRatioMode();
      return;
    }
    applyAspectRatioMode();
  };

  manager.addEventListener('newVideo', reapply);
  manager.addEventListener('playbackStart', reapply);
});

window.addEventListener('resize', () => {
  applyAspectRatioMode();
});
