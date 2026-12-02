import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ASPECT_RATIO_MODES,
  ASPECT_RATIO_MODE_LABELS,
  BAKED_PILLARBOX_ASPECT,
  BAKED_PILLARBOX_SCALE,
  DEFAULT_ASPECT_RATIO_MODE,
  SCREEN_ASPECT,
  classifyVideoLayout,
  computeAspectAdjustStyle,
  cycleAspectRatioMode,
  formatCssNumber,
  isAspectRatioMode,
  scaleToFill,
  type AspectRatioMode
} from './aspect-ratio-core.ts';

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
      assert.equal(typeof ASPECT_RATIO_MODE_LABELS[mode], 'string');
      assert.ok(ASPECT_RATIO_MODE_LABELS[mode].length > 0);
    }
  });
});

describe('classifyVideoLayout', () => {
  it('treats 4:3 and 9:16 as native-narrow', () => {
    assert.equal(classifyVideoLayout(1440, 1080), 'native-narrow');
    assert.equal(classifyVideoLayout(640, 480), 'native-narrow');
    assert.equal(classifyVideoLayout(720, 576), 'native-narrow');
    assert.equal(classifyVideoLayout(1080, 1920), 'native-narrow');
  });

  it('treats ~16:9 as matches-screen, including slight variants', () => {
    assert.equal(classifyVideoLayout(1920, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(1280, 720), 'matches-screen');
    // A few pixels off 1080p 16:9, well within the epsilon.
    assert.equal(classifyVideoLayout(1920, 1072), 'matches-screen');
    assert.equal(classifyVideoLayout(1918, 1080), 'matches-screen');
  });

  it('treats cinema widescreen as native-wide', () => {
    assert.equal(classifyVideoLayout(1920, 816), 'native-wide'); // ~2.35:1
    assert.equal(classifyVideoLayout(1920, 800), 'native-wide'); // 2.40:1
  });

  it('falls back to matches-screen for unusable dimensions', () => {
    assert.equal(classifyVideoLayout(0, 1080), 'matches-screen');
    assert.equal(classifyVideoLayout(1920, 0), 'matches-screen');
    assert.equal(classifyVideoLayout(NaN, 1080), 'matches-screen');
  });
});

describe('scaleToFill', () => {
  it('expands 4:3 to 16:9 on the X axis by 4/3', () => {
    const result = scaleToFill(4 / 3, 16 / 9);
    assert.equal(result.axis, 'x');
    assert.ok(Math.abs(result.factor - 4 / 3) < 1e-10);
    assert.ok(Math.abs(BAKED_PILLARBOX_SCALE - 4 / 3) < 1e-10);
  });

  it('expands 2.35:1 to 16:9 on the Y axis', () => {
    const result = scaleToFill(2.35, 16 / 9);
    assert.equal(result.axis, 'y');
    assert.ok(Math.abs(result.factor - 2.35 / (16 / 9)) < 1e-10);
  });
});

describe('formatCssNumber', () => {
  it('renders the baked 4:3→16:9 factor without floating-point noise', () => {
    assert.equal(formatCssNumber(BAKED_PILLARBOX_SCALE), '1.333333');
  });
});

function style(
  mode: AspectRatioMode,
  videoWidth: number,
  videoHeight: number,
  elementWidth?: number,
  elementHeight?: number
) {
  return computeAspectAdjustStyle({
    mode,
    videoWidth,
    videoHeight,
    elementWidth,
    elementHeight
  });
}

describe('computeAspectAdjustStyle: Original', () => {
  it('never changes the player', () => {
    for (const dims of [
      [1440, 1080],
      [1920, 1080],
      [1920, 800]
    ] as const) {
      const result = style('original', dims[0], dims[1], 1920, 1080);
      assert.deepEqual(result, {
        objectFit: '',
        transform: '',
        fillPlayer: false,
        clipOverflow: false
      });
    }
  });
});

describe('computeAspectAdjustStyle: native 4:3 in a 16:9 element', () => {
  const w = 1440;
  const h = 1080;

  it('Fit uses object-fit contain and fills the player', () => {
    assert.deepEqual(style('fit', w, h, 1920, 1080), {
      objectFit: 'contain',
      transform: '',
      fillPlayer: true,
      clipOverflow: false
    });
  });

  it('Stretch uses object-fit fill (no transform)', () => {
    assert.deepEqual(style('stretch', w, h, 1920, 1080), {
      objectFit: 'fill',
      transform: '',
      fillPlayer: true,
      clipOverflow: false
    });
  });

  it('Zoom uses object-fit cover and clips overflow', () => {
    assert.deepEqual(style('zoom', w, h, 1920, 1080), {
      objectFit: 'cover',
      transform: '',
      fillPlayer: true,
      clipOverflow: true
    });
  });

  it('defaults to the object-fit path when element size is unknown', () => {
    assert.equal(style('stretch', w, h).objectFit, 'fill');
    assert.equal(style('stretch', w, h).transform, '');
  });
});

describe('computeAspectAdjustStyle: native 4:3 in a 4:3 element', () => {
  const w = 1440;
  const h = 1080;

  it('Fit leaves the boxed element alone (already contained)', () => {
    const result = style('fit', w, h, 1440, 1080);
    assert.equal(result.objectFit, 'contain');
    assert.equal(result.transform, '');
    assert.equal(result.fillPlayer, false);
  });

  it('Stretch uses scaleX(4/3) because object-fit cannot expand a 4:3 box', () => {
    const result = style('stretch', w, h, 1440, 1080);
    assert.equal(result.objectFit, '');
    assert.equal(result.transform, 'scaleX(1.333333)');
    assert.equal(result.clipOverflow, true);
    assert.equal(result.fillPlayer, false);
  });

  it('Zoom uses uniform scale(4/3) and clips overflow', () => {
    const result = style('zoom', w, h, 1440, 1080);
    assert.equal(result.objectFit, '');
    assert.equal(result.transform, 'scale(1.333333)');
    assert.equal(result.clipOverflow, true);
  });
});

describe('computeAspectAdjustStyle: 4:3 burned into a 16:9 frame', () => {
  const w = 1920;
  const h = 1080;

  it('Fit forces contain and does not scale (bars stay)', () => {
    assert.deepEqual(style('fit', w, h, 1920, 1080), {
      objectFit: 'contain',
      transform: '',
      fillPlayer: true,
      clipOverflow: false
    });
  });

  it('Stretch uses scaleX(4/3) so side bars leave the frame', () => {
    const result = style('stretch', w, h, 1920, 1080);
    assert.equal(result.objectFit, '');
    assert.equal(result.transform, 'scaleX(1.333333)');
    assert.equal(result.fillPlayer, false);
    assert.equal(result.clipOverflow, true);
  });

  it('Zoom uses scale(4/3) so side bars leave and top/bottom crop', () => {
    const result = style('zoom', w, h, 1920, 1080);
    assert.equal(result.objectFit, '');
    assert.equal(result.transform, 'scale(1.333333)');
    assert.equal(result.clipOverflow, true);
  });

  it('uses the same baked scale even when the element size is unknown', () => {
    assert.equal(style('stretch', w, h).transform, 'scaleX(1.333333)');
    assert.equal(style('zoom', w, h).transform, 'scale(1.333333)');
  });

  it('honours a custom baked content aspect', () => {
    const result = computeAspectAdjustStyle({
      mode: 'zoom',
      videoWidth: w,
      videoHeight: h,
      bakedContentAspect: 1.5
    });
    const expected = SCREEN_ASPECT / 1.5;
    assert.equal(result.transform, `scale(${formatCssNumber(expected)})`);
  });

  it('documents the baked 4:3 assumption constant', () => {
    assert.equal(BAKED_PILLARBOX_ASPECT, 4 / 3);
  });
});

describe('computeAspectAdjustStyle: native widescreen (2.35:1)', () => {
  const w = 1920;
  const h = 816;

  it('Stretch uses object-fit fill when the element is 16:9', () => {
    const result = style('stretch', w, h, 1920, 1080);
    assert.equal(result.objectFit, 'fill');
    assert.equal(result.transform, '');
  });

  it('Zoom uses object-fit cover when the element is 16:9', () => {
    const result = style('zoom', w, h, 1920, 1080);
    assert.equal(result.objectFit, 'cover');
    assert.equal(result.clipOverflow, true);
  });

  it('Stretch uses scaleY when the element itself is cinema-wide', () => {
    const result = style('stretch', w, h, w, h);
    const factor = w / h / (16 / 9);
    assert.equal(result.objectFit, '');
    assert.equal(result.transform, `scaleY(${formatCssNumber(factor)})`);
    assert.equal(result.clipOverflow, true);
  });
});
