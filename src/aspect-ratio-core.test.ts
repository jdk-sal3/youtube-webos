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
  pictureWidthFraction,
  toCssTransform,
  type AspectRatioMode,
  type SampledFrame
} from './aspect-ratio-core.ts';

const W = 1920;
const H = 1080;

describe('isAspectRatioMode', () => {
  it('accepts every supported mode', () => {
    for (const mode of ASPECT_RATIO_MODES) {
      assert.equal(isAspectRatioMode(mode), true);
    }
  });

  it('rejects unknown or non-string values', () => {
    assert.equal(isAspectRatioMode('fill'), false);
    assert.equal(isAspectRatioMode(''), false);
    assert.equal(isAspectRatioMode(null), false);
    assert.equal(isAspectRatioMode(0), false);
  });
});

describe('cycleAspectRatioMode', () => {
  it('walks every mode and wraps to Original', () => {
    let mode: AspectRatioMode = 'original';
    const seen: AspectRatioMode[] = [];
    for (let i = 0; i < ASPECT_RATIO_MODES.length; i++) {
      mode = cycleAspectRatioMode(mode);
      seen.push(mode);
    }
    assert.deepEqual(seen, [
      'fit',
      'stretch',
      'zoom',
      'stretch-alt',
      'original'
    ]);
  });

  it('starts at Original when the current value is unknown', () => {
    assert.equal(cycleAspectRatioMode('nope'), DEFAULT_ASPECT_RATIO_MODE);
    assert.equal(cycleAspectRatioMode(undefined), DEFAULT_ASPECT_RATIO_MODE);
  });

  it('has a label for every mode', () => {
    for (const mode of ASPECT_RATIO_MODES) {
      assert.ok(ASPECT_RATIO_MODE_LABELS[mode].length > 0);
    }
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
  it('trims floating-point noise', () => {
    assert.equal(formatCssNumber(16 / 9 / (4 / 3)), '1.333333');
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

describe('Fit', () => {
  it('is a no-op when YouTube already fits the frame', () => {
    assert.equal(style('fit', [1920, 1080], [1920, 1080]).active, false);
    assert.equal(style('fit', [1440, 1080], [1440, 1080]).active, false);
  });
});

describe('Stretch (transform)', () => {
  it('baked 4:3 in a 16:9 frame: scaleX(4/3), height untouched', () => {
    const s = style('stretch', [1920, 1080], [1920, 1080]);
    assert.equal(s.active, true);
    assert.equal(s.method, 'transform');
    assert.equal(formatCssNumber(s.scaleX), '1.333333');
    assert.equal(s.scaleY, 1);
    assert.equal(toCssTransform(s), 'translate(0px, 0px) scale(1.333333, 1)');
  });

  it('native 4:3 stream in a 1440x1080 box fills the screen', () => {
    const s = style('stretch', [1440, 1080], [1440, 1080]);
    assert.equal(formatCssNumber(s.scaleX), '1.333333');
    assert.equal(s.scaleY, 1);
  });

  it('native 4:3 stream in a full-screen box stays fully stretched', () => {
    const s = style('stretch', [1440, 1080], [1920, 1080]);
    assert.equal(s.active, false);
  });

  it('works for any measured picture aspect (3:2 → 16/9 / 1.5)', () => {
    const s = style('stretch', [1920, 1080], [1920, 1080], 1.5);
    assert.ok(Math.abs(s.scaleX - 16 / 9 / 1.5) < 1e-9);
    assert.equal(s.scaleY, 1);
  });

  it('leaves a frame without bars alone', () => {
    assert.equal(
      style('stretch', [1920, 1080], [1920, 1080], 16 / 9).active,
      false
    );
  });

  it('native 2.35:1 in a 1920x817 box scales Y to fill the height', () => {
    const s = style('stretch', [1920, 817], [1920, 817]);
    assert.equal(s.scaleX, 1);
    assert.ok(Math.abs(s.scaleY - 1080 / 817) < 1e-9);
  });

  it('re-centres an off-centre element', () => {
    const s = computeAspectAdjustStyle({
      mode: 'stretch',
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
  });
});

describe('Zoom (uniform transform)', () => {
  it('baked 4:3: scale(4/3) like the build that worked on the TV', () => {
    const s = style('zoom', [1920, 1080], [1920, 1080]);
    assert.equal(s.method, 'transform');
    assert.equal(formatCssNumber(s.scaleX), '1.333333');
    assert.equal(s.scaleX, s.scaleY);
    assert.equal(
      toCssTransform(s),
      'translate(0px, 0px) scale(1.333333, 1.333333)'
    );
  });

  it('native 4:3 in a 1440x1080 box covers the screen uniformly', () => {
    const s = style('zoom', [1440, 1080], [1440, 1080]);
    assert.equal(formatCssNumber(s.scaleX), '1.333333');
    assert.equal(s.scaleX, s.scaleY);
  });

  it('native 21:9 in a 1920x817 box covers the screen height', () => {
    const s = style('zoom', [1920, 817], [1920, 817]);
    assert.ok(Math.abs(s.scaleX - 1080 / 817) < 1e-9);
    assert.equal(s.scaleX, s.scaleY);
  });
});

describe('Stretch (alt, layout box)', () => {
  it('baked 4:3: 2560x1080 box at left -320', () => {
    const s = style('stretch-alt', [1920, 1080], [1920, 1080]);
    assert.equal(s.method, 'layout');
    assert.deepEqual(s.box, { width: 2560, height: 1080, left: -320, top: 0 });
  });

  it('native 4:3 1440x1080 element: 1920x1080 box', () => {
    const s = style('stretch-alt', [1440, 1080], [1440, 1080]);
    assert.deepEqual(s.box, { width: 1920, height: 1080, left: 0, top: 0 });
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
    // 405 wide / 270 high = 1.5
    const aspect = measureContentAspect([thumb(37, 441)], opts);
    assert.ok(aspect !== null && Math.abs(aspect - 1.5) < 0.01);
  });

  it('reports no bars for full-width pictures', () => {
    assert.equal(measureContentAspect([thumb(0, 479)], opts), 16 / 9);
  });

  it('keeps bars that stay dark in every frame, ignoring dark scenes', () => {
    // First frame is dark at the edges of the picture; second shows them.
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
