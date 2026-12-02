import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ASPECT_RATIO_MODES,
  ASPECT_RATIO_MODE_LABELS,
  DEFAULT_ASPECT_RATIO_MODE,
  classifyVideoLayout,
  computeAspectAdjustStyle,
  cycleAspectRatioMode,
  formatCssNumber,
  isAspectRatioMode,
  measureContentAspect,
  normalizeAspectRatioMode,
  pictureWidthFraction,
  toCssTransform,
  type AspectRatioMode,
  type SampledFrame
} from './aspect-ratio-core.ts';

const W = 1920;
const H = 1080;

describe('isAspectRatioMode / normalizeAspectRatioMode', () => {
  it('accepts only Original and Zoom', () => {
    assert.deepEqual([...ASPECT_RATIO_MODES], ['original', 'zoom']);
    assert.equal(isAspectRatioMode('original'), true);
    assert.equal(isAspectRatioMode('zoom'), true);
    assert.equal(isAspectRatioMode('fit'), false);
    assert.equal(isAspectRatioMode('stretch'), false);
    assert.equal(isAspectRatioMode('stretch-alt'), false);
    assert.equal(isAspectRatioMode(''), false);
    assert.equal(isAspectRatioMode(null), false);
  });

  it('migrates earlier-build values to Original, keeps Zoom', () => {
    assert.equal(normalizeAspectRatioMode('zoom'), 'zoom');
    assert.equal(normalizeAspectRatioMode('original'), 'original');
    for (const value of ['fit', 'stretch', 'stretch-alt', 'nope', undefined]) {
      assert.equal(normalizeAspectRatioMode(value), DEFAULT_ASPECT_RATIO_MODE);
    }
  });

  it('has a label for every mode', () => {
    for (const mode of ASPECT_RATIO_MODES) {
      assert.ok(ASPECT_RATIO_MODE_LABELS[mode].length > 0);
    }
  });
});

describe('cycleAspectRatioMode', () => {
  it('toggles Original ↔ Zoom', () => {
    assert.equal(cycleAspectRatioMode('original'), 'zoom');
    assert.equal(cycleAspectRatioMode('zoom'), 'original');
  });

  it('treats earlier-build values as Original, so the next step is Zoom', () => {
    assert.equal(cycleAspectRatioMode('stretch'), 'zoom');
    assert.equal(cycleAspectRatioMode('fit'), 'zoom');
    assert.equal(cycleAspectRatioMode('stretch-alt'), 'zoom');
    assert.equal(cycleAspectRatioMode(undefined), 'zoom');
  });
});

describe('classifyVideoLayout', () => {
  it('classifies narrow, 16:9 and wide frames', () => {
    assert.equal(classifyVideoLayout(1440, 1080), 'native-narrow');
    assert.equal(classifyVideoLayout(1080, 1920), 'native-narrow');
    assert.equal(classifyVideoLayout(1920, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(1918, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(1920, 816), 'native-wide');
    assert.equal(classifyVideoLayout(0, 1080), 'matches-screen');
  });
});

describe('formatCssNumber / toCssTransform', () => {
  it('emits the proven uniform scale() form', () => {
    assert.equal(formatCssNumber(16 / 9 / (4 / 3)), '1.333333');
    assert.equal(
      toCssTransform({
        active: true,
        scale: 4 / 3,
        translateX: 0,
        translateY: 0
      }),
      'scale(1.333333)'
    );
  });

  it('adds a translate when the element is off-centre', () => {
    assert.equal(
      toCssTransform({
        active: true,
        scale: 4 / 3,
        translateX: 40,
        translateY: -10
      }),
      'translate(40px, -10px) scale(1.333333)'
    );
  });
});

/** Element box centred on the screen. */
function box(width: number, height: number) {
  return {
    elementWidth: width,
    elementHeight: height,
    elementCenterX: W / 2,
    elementCenterY: H / 2,
    screenWidth: W,
    screenHeight: H
  };
}

function style(
  mode: AspectRatioMode,
  video: [number, number],
  element: [number, number],
  contentAspect?: number
) {
  return computeAspectAdjustStyle({
    mode,
    videoWidth: video[0],
    videoHeight: video[1],
    ...box(element[0], element[1]),
    ...(contentAspect === undefined ? {} : { contentAspect })
  });
}

describe('pictureWidthFraction', () => {
  it('is 1 for native streams and bar-free frames', () => {
    assert.equal(pictureWidthFraction(1440, 1080, undefined), 1);
    assert.equal(pictureWidthFraction(1920, 1080, 16 / 9), 1);
  });

  it('is 3/4 for 4:3 baked into a 16:9 frame (default and measured)', () => {
    assert.ok(
      Math.abs(pictureWidthFraction(1920, 1080, undefined) - 0.75) < 1e-9
    );
    assert.ok(Math.abs(pictureWidthFraction(1920, 1080, 4 / 3) - 0.75) < 1e-9);
  });
});

describe('Original', () => {
  it('never changes the player', () => {
    assert.equal(style('original', [1920, 1080], [1920, 1080]).active, false);
    assert.equal(style('original', [1440, 1080], [1440, 1080]).active, false);
  });
});

describe('Zoom (uniform transform)', () => {
  it('baked 4:3: scale(4/3), the transform that worked on the TV', () => {
    const s = style('zoom', [1920, 1080], [1920, 1080]);
    assert.equal(s.active, true);
    assert.equal(formatCssNumber(s.scale), '1.333333');
    assert.equal(s.translateX, 0);
    assert.equal(s.translateY, 0);
    assert.equal(toCssTransform(s), 'scale(1.333333)');
  });

  it('native 4:3 in a 1440x1080 box covers the screen uniformly', () => {
    const s = style('zoom', [1440, 1080], [1440, 1080]);
    assert.equal(formatCssNumber(s.scale), '1.333333');
  });

  it('native 21:9 in a 1920x817 box covers the screen height', () => {
    const s = style('zoom', [1920, 817], [1920, 817]);
    assert.ok(Math.abs(s.scale - 1080 / 817) < 1e-9);
  });

  it('uses the measured picture aspect (3:2)', () => {
    const s = style('zoom', [1920, 1080], [1920, 1080], 1.5);
    assert.ok(Math.abs(s.scale - 16 / 9 / 1.5) < 1e-9);
  });

  it('leaves a full-screen 16:9 frame without bars alone', () => {
    assert.equal(
      style('zoom', [1920, 1080], [1920, 1080], 16 / 9).active,
      false
    );
  });

  it('re-centres an off-centre element', () => {
    const s = computeAspectAdjustStyle({
      mode: 'zoom',
      videoWidth: 1440,
      videoHeight: 1080,
      elementWidth: 1440,
      elementHeight: 1080,
      elementCenterX: 700,
      elementCenterY: 540,
      screenWidth: W,
      screenHeight: H
    });
    assert.equal(s.translateX, W / 2 - 700);
    assert.equal(s.translateY, 0);
    assert.equal(formatCssNumber(s.scale), '1.333333');
  });
});

/** 480x360 "thumbnail": 16:9 frame in rows 45..314, picture columns given. */
function thumb(pictureLeft: number, pictureRight: number, bright = 200) {
  const width = 480;
  const height = 360;
  const data = new Uint8Array(width * height * 4);
  for (let y = 45; y < 315; y++) {
    for (let x = pictureLeft; x <= pictureRight; x++) {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = bright;
      data[i + 3] = 255;
    }
  }
  return { width, height, data } satisfies SampledFrame;
}

describe('measureContentAspect', () => {
  const opts = { frameTop: 45, frameHeight: 270 };

  it('measures 4:3 pillarbox bars (60px each side of 480)', () => {
    const aspect = measureContentAspect([thumb(60, 419)], opts);
    assert.ok(aspect !== null && Math.abs(aspect - 4 / 3) < 0.01);
  });

  it('measures 3:2 content', () => {
    const aspect = measureContentAspect([thumb(37, 441)], opts);
    assert.ok(aspect !== null && Math.abs(aspect - 1.5) < 0.01);
  });

  it('reports no bars for full-width pictures', () => {
    assert.equal(measureContentAspect([thumb(0, 479)], opts), 16 / 9);
  });

  it('keeps bars that stay dark in every frame, ignoring dark scenes', () => {
    const aspect = measureContentAspect(
      [thumb(100, 379), thumb(60, 419)],
      opts
    );
    assert.ok(aspect !== null && Math.abs(aspect - 4 / 3) < 0.01);
  });

  it('returns null for an all-dark or mismatched sample', () => {
    assert.equal(measureContentAspect([thumb(10, 5)], opts), null);
    assert.equal(measureContentAspect([], opts), null);
    assert.equal(
      measureContentAspect([thumb(60, 419)], {
        frameTop: 300,
        frameHeight: 270
      }),
      null
    );
  });
});
