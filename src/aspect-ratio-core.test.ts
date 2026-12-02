import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ASPECT_RATIO_MODES,
  ASPECT_RATIO_MODE_LABELS,
  DEFAULT_ASPECT_RATIO_MODE,
  classifyVideoLayout,
  computeAspectAdjustStyle,
  computeBoxPixels,
  cycleAspectRatioMode,
  formatCssNumber,
  isAspectRatioMode,
  measureContentAspect,
  type AspectRatioMode,
  type SampledFrame
} from './aspect-ratio-core.ts';

const SCREEN_W = 1920;
const SCREEN_H = 1080;

describe('isAspectRatioMode', () => {
  it('accepts the four supported modes', () => {
    for (const mode of ASPECT_RATIO_MODES) {
      assert.equal(isAspectRatioMode(mode), true);
    }
  });

  it('rejects unknown or non-string values', () => {
    assert.equal(isAspectRatioMode('fill'), false);
    assert.equal(isAspectRatioMode(''), false);
    assert.equal(isAspectRatioMode(null), false);
    assert.equal(isAspectRatioMode(undefined), false);
    assert.equal(isAspectRatioMode(0), false);
  });
});

describe('cycleAspectRatioMode', () => {
  it('walks Original → Fit → Stretch → Zoom → Original', () => {
    assert.equal(cycleAspectRatioMode('original'), 'fit');
    assert.equal(cycleAspectRatioMode('fit'), 'stretch');
    assert.equal(cycleAspectRatioMode('stretch'), 'zoom');
    assert.equal(cycleAspectRatioMode('zoom'), 'original');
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
  it('treats 4:3 and 9:16 as native-narrow', () => {
    assert.equal(classifyVideoLayout(1440, 1080), 'native-narrow');
    assert.equal(classifyVideoLayout(640, 480), 'native-narrow');
    assert.equal(classifyVideoLayout(1080, 1920), 'native-narrow');
  });

  it('treats ~16:9 as matches-screen', () => {
    assert.equal(classifyVideoLayout(1920, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(1280, 720), 'matches-screen');
    assert.equal(classifyVideoLayout(1918, 1080), 'matches-screen');
  });

  it('treats cinema widescreen as native-wide', () => {
    assert.equal(classifyVideoLayout(1920, 816), 'native-wide');
  });

  it('falls back to matches-screen for unusable dimensions', () => {
    assert.equal(classifyVideoLayout(0, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(NaN, 1080), 'matches-screen');
  });
});

function style(
  mode: AspectRatioMode,
  videoWidth: number,
  videoHeight: number,
  contentAspect?: number
) {
  return computeAspectAdjustStyle({
    mode,
    videoWidth,
    videoHeight,
    ...(contentAspect === undefined ? {} : { contentAspect })
  });
}

function pixels(s: ReturnType<typeof style>) {
  return computeBoxPixels(s, SCREEN_W, SCREEN_H);
}

describe('formatCssNumber', () => {
  it('trims floating-point noise', () => {
    assert.equal(formatCssNumber(16 / 9 / (4 / 3)), '1.333333');
  });
});

describe('Original', () => {
  it('never changes the player', () => {
    for (const [w, h] of [
      [1440, 1080],
      [1920, 1080],
      [1920, 800]
    ] as const) {
      assert.equal(style('original', w, h).active, false);
    }
  });
});

describe('Fit', () => {
  it('uses a screen-sized contain box for every source', () => {
    for (const [w, h] of [
      [1440, 1080],
      [1920, 1080],
      [1920, 800]
    ] as const) {
      const s = style('fit', w, h);
      assert.equal(s.active, true);
      assert.equal(s.objectFit, 'contain');
      assert.deepEqual(pixels(s), {
        width: 1920,
        height: 1080,
        left: 0,
        top: 0
      });
      assert.equal(s.clipOverflow, false);
    }
  });
});

describe('Stretch: native streams fill the whole screen', () => {
  it('4:3 stream → 1920x1080 box, object-fit fill', () => {
    const s = style('stretch', 1440, 1080);
    assert.equal(s.objectFit, 'fill');
    assert.deepEqual(pixels(s), { width: 1920, height: 1080, left: 0, top: 0 });
  });

  it('3:2 (9:6) stream → 1920x1080 box, object-fit fill', () => {
    const s = style('stretch', 1620, 1080);
    assert.equal(s.objectFit, 'fill');
    assert.deepEqual(pixels(s), { width: 1920, height: 1080, left: 0, top: 0 });
  });

  it('2.35:1 stream → 1920x1080 box, object-fit fill', () => {
    const s = style('stretch', 1920, 816);
    assert.equal(s.objectFit, 'fill');
    assert.deepEqual(pixels(s), { width: 1920, height: 1080, left: 0, top: 0 });
  });
});

describe('Stretch: picture with baked bars inside a 16:9 frame', () => {
  it('defaults to 4:3: 2560x1080 box at left -320 (picture fills 1920)', () => {
    const s = style('stretch', 1920, 1080);
    assert.equal(s.objectFit, 'fill');
    assert.equal(s.clipOverflow, true);
    assert.deepEqual(pixels(s), {
      width: 2560,
      height: 1080,
      left: -320,
      top: 0
    });
  });

  it('uses the measured picture aspect (3:2)', () => {
    const s = style('stretch', 1920, 1080, 1.5);
    // 16/9 / 1.5 = 1.185185 → 2276 wide
    assert.deepEqual(pixels(s), {
      width: 2276,
      height: 1080,
      left: -178,
      top: 0
    });
  });

  it('picture bar width always ends exactly at the screen edges', () => {
    for (const aspect of [1.25, 4 / 3, 1.37, 1.5, 1.66]) {
      const box = pixels(style('stretch', 1920, 1080, aspect));
      // Visible picture inside the (16:9-filled) box is `aspect` of the
      // frame height; its scaled width must equal the screen width.
      const pictureWidth = box.width * (aspect / (16 / 9));
      assert.ok(Math.abs(pictureWidth - SCREEN_W) <= 1.5, String(aspect));
    }
  });

  it('does not enlarge a frame without bars', () => {
    const s = style('stretch', 1920, 1080, 16 / 9);
    assert.deepEqual(pixels(s), { width: 1920, height: 1080, left: 0, top: 0 });
    assert.equal(s.clipOverflow, false);
  });
});

describe('Zoom', () => {
  it('baked 4:3 picture: uniform 4/3 box centred on the screen', () => {
    const s = style('zoom', 1920, 1080);
    assert.deepEqual(pixels(s), {
      width: 2560,
      height: 1440,
      left: -320,
      top: -180
    });
    assert.equal(s.clipOverflow, true);
  });

  it('native 4:3 stream: full width, taller box', () => {
    const s = style('zoom', 1440, 1080);
    assert.equal(s.objectFit, 'cover');
    assert.deepEqual(pixels(s), {
      width: 1920,
      height: 1440,
      left: 0,
      top: -180
    });
  });

  it('native 2.35:1 stream: full height, wider box', () => {
    const s = style('zoom', 1920, 816);
    const box = pixels(s);
    assert.equal(box.height, 1080);
    assert.ok(box.width > 1920);
    assert.equal(box.left, Math.round((1920 - box.width) / 2));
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
