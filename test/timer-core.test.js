import { describe, expect, it, vi } from 'vite-plus/test';
import {
  bellForTransition,
  buildMaskAlpha,
  buildVideoConstraints,
  cameraErrorMessage,
  computeState,
  drawBigTimer,
  drawPlainBackground,
  drawRoundedRect,
  drawSpeakerCover,
  drawSpeakerFramed,
  drawTimingRules,
  formatTime,
  getUserMediaWithFallback,
  isOvertime,
  isTheme,
  keyAction,
  PRESETS,
  parseTime,
  personBoundingBox,
  presetDisplayName,
  readSettings,
  renderStage,
  shouldIgnoreKey,
  smoothBox,
  stateLabel,
  TIMER_ZONE,
  validateCustomTimes,
} from '../timer-core.js';

// Recording 2D-context stub: methods push [name, ...args]; properties are
// plain assignable fields. measureText is overridable per test.
function makeCtx() {
  const calls = [];
  const ctx = {
    calls,
    measureText: (t) => ({ width: t.length }),
    names: () => calls.map((c) => c[0]),
  };
  const methods = [
    'save',
    'restore',
    'beginPath',
    'moveTo',
    'arcTo',
    'rect',
    'clip',
    'closePath',
    'fill',
    'stroke',
    'drawImage',
    'fillRect',
    'strokeText',
    'fillText',
    'putImageData',
    'clearRect',
    'strokeRect',
  ];
  for (const m of methods) ctx[m] = (...args) => calls.push([m, ...args]);
  ctx.createRadialGradient = (...args) => {
    calls.push(['createRadialGradient', ...args]);
    return { addColorStop: () => {} };
  };
  return ctx;
}

describe('parseTime', () => {
  it('parses m:ss to seconds', () => {
    expect(parseTime('1:30')).toBe(90);
    expect(parseTime('0:05')).toBe(5);
    expect(parseTime('10:00')).toBe(600);
    expect(parseTime('  2:00  ')).toBe(120);
  });
  it('returns NaN on bad input', () => {
    expect(parseTime('abc')).toBeNaN();
    expect(parseTime('1:60')).toBeNaN();
    expect(parseTime('90')).toBeNaN();
    expect(parseTime(90)).toBeNaN();
    expect(parseTime(null)).toBeNaN();
  });
});

describe('formatTime', () => {
  it('formats seconds as m:ss', () => {
    expect(formatTime(90)).toBe('1:30');
    expect(formatTime(5)).toBe('0:05');
    expect(formatTime(600)).toBe('10:00');
  });
  it('floors and clamps', () => {
    expect(formatTime(90.9)).toBe('1:30');
    expect(formatTime(-5)).toBe('0:00');
  });
});

describe('computeState / isOvertime', () => {
  const t = PRESETS.prepared; // {green:300,yellow:360,red:420}
  it('maps elapsed to state at boundaries', () => {
    expect(computeState(0, t)).toBe('start');
    expect(computeState(299, t)).toBe('start');
    expect(computeState(300, t)).toBe('green');
    expect(computeState(359, t)).toBe('green');
    expect(computeState(360, t)).toBe('yellow');
    expect(computeState(419, t)).toBe('yellow');
    expect(computeState(420, t)).toBe('red');
    expect(computeState(9999, t)).toBe('red');
  });
  it('flags overtime one second past red + margin', () => {
    expect(isOvertime(449, t)).toBe(false);
    // 7:30 is the last qualifying second, not the first overtime one.
    expect(isOvertime(450, t)).toBe(false);
    expect(isOvertime(450.9, t)).toBe(false);
    expect(isOvertime(451, t)).toBe(true);
  });
});

describe('validateCustomTimes', () => {
  it('accepts ordered valid times', () => {
    expect(validateCustomTimes('1:00', '1:30', '2:00')).toEqual({
      ok: true,
      value: { green: 60, yellow: 90, red: 120 },
    });
  });
  it('rejects bad format', () => {
    const r = validateCustomTimes('x', '1:30', '2:00');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/m:ss/);
  });
  it('rejects out-of-order times', () => {
    const r = validateCustomTimes('2:00', '1:30', '1:00');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Green < Yellow < Red/);
  });
});

describe('readSettings', () => {
  const store = (obj) => (k) => (k in obj ? obj[k] : null);
  it('reads a valid preset, custom times, and bell', () => {
    const s = readSettings(
      store({
        'tmtimer.preset': 'evaluation',
        'tmtimer.customTimes': JSON.stringify({ green: 1, yellow: 2, red: 3 }),
        'tmtimer.bell': '1',
      })
    );
    expect(s).toEqual({
      preset: 'evaluation',
      customTimes: { green: 1, yellow: 2, red: 3 },
      bellEnabled: true,
    });
  });
  it('reads a valid theme and ignores an unknown one', () => {
    expect(readSettings(store({ 'tmtimer.theme': 'plain' })).theme).toBe('plain');
    expect(readSettings(store({ 'tmtimer.theme': 'bogus' })).theme).toBeUndefined();
  });
  it('accepts the custom preset keyword', () => {
    expect(readSettings(store({ 'tmtimer.preset': 'custom' })).preset).toBe('custom');
  });
  it('ignores an unknown preset and malformed custom times', () => {
    const s = readSettings(
      store({
        'tmtimer.preset': 'bogus',
        'tmtimer.customTimes': JSON.stringify({ green: 'x' }),
      })
    );
    expect(s.preset).toBeUndefined();
    expect(s.customTimes).toBeUndefined();
    expect(s.bellEnabled).toBe(false);
  });
  it('survives corrupt JSON', () => {
    const s = readSettings(store({ 'tmtimer.customTimes': '{not json' }));
    expect(s.customTimes).toBeUndefined();
  });
  it('rejects hand-edited custom times that violate green < yellow < red', () => {
    const s = readSettings(
      store({
        'tmtimer.customTimes': JSON.stringify({ green: 120, yellow: 90, red: 60 }),
      })
    );
    expect(s.customTimes).toBeUndefined();
  });
});

describe('bellForTransition', () => {
  it('returns a frequency on a real transition when enabled', () => {
    expect(bellForTransition('start', 'green', true)).toBe(440);
    expect(bellForTransition('green', 'yellow', true)).toBe(660);
    expect(bellForTransition('yellow', 'red', true)).toBe(880);
  });
  it('returns null when disabled, unchanged, or untoned', () => {
    expect(bellForTransition('start', 'green', false)).toBeNull();
    expect(bellForTransition('green', 'green', true)).toBeNull();
    expect(bellForTransition('red', 'start', true)).toBeNull();
  });
});

describe('stateLabel', () => {
  it('maps state to label + data-state', () => {
    expect(stateLabel('start', false)).toEqual({ label: 'START', dataState: '' });
    expect(stateLabel('green', false)).toEqual({ label: 'GREEN', dataState: 'green' });
    expect(stateLabel('red', true)).toEqual({ label: 'OVERTIME', dataState: 'overtime' });
  });
});

describe('keyAction', () => {
  it('maps digits to preset actions', () => {
    expect(keyAction('1')).toBe('preset:0');
    expect(keyAction('6')).toBe('preset:5');
  });
  it('maps letters and symbols', () => {
    expect(keyAction(' ')).toBe('toggle');
    expect(keyAction('r')).toBe('reset');
    expect(keyAction('R')).toBe('reset');
    expect(keyAction('/')).toBe('help');
    expect(keyAction('l')).toBe('theme');
    expect(keyAction('L')).toBe('theme');
  });
  it('returns null for unbound keys', () => {
    expect(keyAction('7')).toBeNull();
    expect(keyAction('x')).toBeNull();
  });
});

describe('shouldIgnoreKey', () => {
  it('ignores when a modifier is held', () => {
    expect(shouldIgnoreKey(null, { metaKey: true })).toBe(true);
    expect(shouldIgnoreKey(null, { ctrlKey: true })).toBe(true);
    expect(shouldIgnoreKey(null, { altKey: true })).toBe(true);
  });
  it('ignores when focus is in a text field', () => {
    expect(shouldIgnoreKey({ tagName: 'INPUT' }, {})).toBe(true);
    expect(shouldIgnoreKey({ tagName: 'TEXTAREA' }, {})).toBe(true);
    expect(shouldIgnoreKey({ isContentEditable: true }, {})).toBe(true);
  });
  it('does not ignore for plain elements or no focus', () => {
    expect(shouldIgnoreKey(null, {})).toBe(false);
    expect(shouldIgnoreKey({ tagName: 'DIV' }, {})).toBe(false);
  });
});

describe('buildVideoConstraints', () => {
  it('pins an exact deviceId when given', () => {
    expect(buildVideoConstraints('cam1').video.deviceId).toEqual({ exact: 'cam1' });
  });
  it('leaves deviceId undefined when omitted', () => {
    expect(buildVideoConstraints().video.deviceId).toBeUndefined();
  });
});

describe('getUserMediaWithFallback', () => {
  it('returns the stream on success', async () => {
    const md = { getUserMedia: vi.fn().mockResolvedValue('STREAM') };
    await expect(getUserMediaWithFallback(md, 'cam1')).resolves.toBe('STREAM');
    expect(md.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('drops a stale pin and retries with the default camera', async () => {
    const err = Object.assign(new Error('over'), { name: 'OverconstrainedError' });
    const md = {
      getUserMedia: vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce('FALLBACK'),
    };
    const onDrop = vi.fn();
    await expect(getUserMediaWithFallback(md, 'stale', onDrop)).resolves.toBe('FALLBACK');
    expect(onDrop).toHaveBeenCalledOnce();
    expect(md.getUserMedia.mock.calls[1][0].video.deviceId).toBeUndefined();
  });
  it('rethrows unrelated errors', async () => {
    const err = Object.assign(new Error('boom'), { name: 'NotAllowedError' });
    const md = { getUserMedia: vi.fn().mockRejectedValue(err) };
    await expect(getUserMediaWithFallback(md, 'cam1')).rejects.toThrow('boom');
  });
  it('rethrows when there is no pin to drop', async () => {
    const err = Object.assign(new Error('nf'), { name: 'NotFoundError' });
    const md = { getUserMedia: vi.fn().mockRejectedValue(err) };
    await expect(getUserMediaWithFallback(md, undefined)).rejects.toThrow('nf');
  });
});

describe('cameraErrorMessage', () => {
  it('maps known error names', () => {
    expect(cameraErrorMessage({ name: 'NotAllowedError' })).toMatch(/permission denied/);
    expect(cameraErrorMessage({ name: 'NotFoundError' })).toMatch(/No camera found/);
  });
  it('falls back to message or name', () => {
    expect(cameraErrorMessage({ message: 'weird' })).toBe('Camera error: weird');
    expect(cameraErrorMessage({ name: 'OddError' })).toBe('Camera error: OddError');
  });
});

describe('buildMaskAlpha', () => {
  it('sets alpha 0 for background and 255 for person pixels', () => {
    const cat = Uint8Array.from([0, 1, 0, 4]);
    const px = new Uint8ClampedArray(16); // 4 RGBA pixels
    buildMaskAlpha(cat, px);
    expect([px[3], px[7], px[11], px[15]]).toEqual([0, 255, 0, 255]);
  });
});

describe('drawRoundedRect', () => {
  it('emits a closed path', () => {
    const ctx = makeCtx();
    drawRoundedRect(ctx, 0, 0, 100, 50, 8);
    const names = ctx.names();
    expect(names[0]).toBe('beginPath');
    expect(names).toContain('arcTo');
    expect(names.at(-1)).toBe('closePath');
  });
});

describe('drawSpeakerCover', () => {
  const zone = { x: 140, y: 200, w: 1640, h: 760 };
  it('crops the sides of a wide source', () => {
    const ctx = makeCtx();
    drawSpeakerCover(ctx, { width: 4000, height: 1000 }, zone);
    expect(ctx.names()).toContain('drawImage');
  });
  it('crops the top/bottom of a tall source', () => {
    const ctx = makeCtx();
    drawSpeakerCover(ctx, { width: 1000, height: 4000 }, zone);
    expect(ctx.names()).toContain('drawImage');
  });
  it('skips a zero-size source', () => {
    const ctx = makeCtx();
    drawSpeakerCover(ctx, { width: 0, height: 0 }, zone);
    expect(ctx.calls).toHaveLength(0);
  });
});

describe('personBoundingBox', () => {
  it('returns the normalized box around person pixels', () => {
    // 4x4 mask with person (class 1) in a 2x2 block at cols 1-2, rows 1-2.
    const w = 4;
    const h = 4;
    const m = new Uint8Array(w * h);
    m[1 * w + 1] = 1;
    m[1 * w + 2] = 1;
    m[2 * w + 1] = 1;
    m[2 * w + 2] = 4;
    const box = personBoundingBox(m, w, h);
    expect(box).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  });
  it('returns null when no person pixels exist', () => {
    expect(personBoundingBox(new Uint8Array(16), 4, 4)).toBeNull();
  });
});

describe('smoothBox', () => {
  const a = { x: 0, y: 0, w: 1, h: 1 };
  const b = { x: 1, y: 1, w: 0, h: 0 };
  it('eases from prev toward next by alpha', () => {
    expect(smoothBox(a, b, 0.5)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });
  it('returns next when there is no prev, and keeps prev when next is null', () => {
    expect(smoothBox(null, b)).toBe(b);
    expect(smoothBox(a, null)).toBe(a);
  });
});

describe('drawSpeakerFramed', () => {
  const zone = { x: 140, y: 200, w: 1640, h: 772 };
  const src = { width: 1280, height: 720 };
  it('clips to the zone and draws the scaled source', () => {
    const ctx = makeCtx();
    drawSpeakerFramed(ctx, src, zone, { x: 0.3, y: 0.2, w: 0.4, h: 0.6 });
    expect(ctx.names()).toContain('clip');
    const draw = ctx.calls.find((c) => c[0] === 'drawImage');
    expect(draw).toBeTruthy();
    // The person's bottom lands on the floor of the zone: dy + s*personBottom == zone bottom.
    const [, , dx, dy, dw, dh] = draw;
    const s = dw / src.width;
    const personBottom = (0.2 + 0.6) * src.height;
    expect(dy + s * personBottom).toBeCloseTo(zone.y + zone.h, 3);
    // And horizontally centered on the person.
    const personCx = (0.3 + 0.4 / 2) * src.width;
    expect(dx + s * personCx).toBeCloseTo(zone.x + zone.w / 2, 3);
    expect(dh).toBeCloseTo(src.height * s, 3);
  });
  it('no-ops without a box, a sized source, or a zero-area box', () => {
    const ctx = makeCtx();
    drawSpeakerFramed(ctx, src, zone, null);
    drawSpeakerFramed(ctx, { width: 0, height: 0 }, zone, { x: 0, y: 0, w: 1, h: 1 });
    drawSpeakerFramed(ctx, src, zone, { x: 0.5, y: 0.5, w: 0, h: 0 });
    expect(ctx.calls).toHaveLength(0);
  });
});

describe('presetDisplayName', () => {
  it('maps known presets to friendly names', () => {
    expect(presetDisplayName('prepared')).toBe('Prepared Speech');
    expect(presetDisplayName('table-topics')).toBe('Table Topics');
  });
  it('falls back to Custom for unknown/custom presets', () => {
    expect(presetDisplayName('custom')).toBe('Custom');
    expect(presetDisplayName('nope')).toBe('Custom');
  });
});

describe('drawTimingRules', () => {
  it('draws the category label and a chip per threshold', () => {
    const ctx = makeCtx();
    drawTimingRules(ctx, { label: 'Prepared Speech', thresholds: PRESETS.prepared });
    const texts = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(texts).toContain('Prepared Speech');
    expect(texts).toEqual(expect.arrayContaining(['5:00', '6:00', '7:00']));
    // Each chip is a rounded-rect pill.
    expect(ctx.names().filter((n) => n === 'arcTo').length).toBeGreaterThanOrEqual(12);
  });
  it('renders chips without a label', () => {
    const ctx = makeCtx();
    drawTimingRules(ctx, { thresholds: PRESETS.evaluation });
    const texts = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(texts).not.toContain('Prepared Speech');
    expect(texts).toEqual(expect.arrayContaining(['2:00', '2:30', '3:00']));
  });
  it('inks the label dark on yellow and white elsewhere', () => {
    const labelInk = (state) => {
      const ctx = makeCtx();
      let ink;
      ctx.fillText = (t) => {
        if (t === 'Prepared Speech') ink = ctx.fillStyle;
      };
      drawTimingRules(ctx, { label: 'Prepared Speech', thresholds: PRESETS.prepared, state });
      return ink;
    };
    expect(labelInk('yellow')).toBe('rgba(36,31,0,0.86)');
    for (const s of ['start', 'green', 'red']) expect(labelInk(s)).toBe('#ffffff');
  });
  it('no-ops without thresholds', () => {
    const ctx = makeCtx();
    drawTimingRules(ctx, { label: 'Prepared Speech' });
    expect(ctx.calls).toHaveLength(0);
  });
});

describe('drawBigTimer', () => {
  const zone = { x: 140, y: 200, w: 1640, h: 760 };
  const yOf = (ctx, text) => ctx.calls.find((c) => c[0] === 'fillText' && c[1] === text)[3];

  it('centers the timer zone on the stage midline', () => {
    expect(TIMER_ZONE.y + TIMER_ZONE.h / 2).toBe(540);
  });
  it('keeps the digits centered in the zone, overtime or not', () => {
    const centerY = zone.y + zone.h / 2;
    const plain = makeCtx();
    drawBigTimer(plain, zone, '7:30', false);
    const over = makeCtx();
    drawBigTimer(over, zone, '7:31', true);
    expect(yOf(plain, '7:30')).toBe(centerY);
    expect(yOf(over, '7:31')).toBe(centerY);
    // ...with the label hanging below them.
    expect(yOf(over, 'OVERTIME')).toBeGreaterThan(centerY);
  });
  it('draws just the timer when not overtime', () => {
    const ctx = makeCtx();
    drawBigTimer(ctx, zone, '1:30', false);
    const fills = ctx.calls.filter((c) => c[0] === 'fillText');
    expect(fills).toHaveLength(1);
    expect(fills[0][1]).toBe('1:30');
  });
  it('adds an OVERTIME label when overtime', () => {
    const ctx = makeCtx();
    drawBigTimer(ctx, zone, '7:30', true);
    const labels = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(labels).toContain('OVERTIME');
  });
  it('shrinks the font when the text overflows', () => {
    const ctx = makeCtx();
    ctx.measureText = () => ({ width: 99999 });
    drawBigTimer(ctx, zone, '88:88', false);
    expect(ctx.names()).toContain('fillText');
  });
});

describe('isTheme', () => {
  it('accepts the two known themes only', () => {
    expect(isTheme('toastmasters')).toBe(true);
    expect(isTheme('plain')).toBe(true);
    expect(isTheme('rainbow')).toBe(false);
    expect(isTheme(null)).toBe(false);
  });
});

describe('drawPlainBackground', () => {
  it('floods the frame, frames it, and labels the state — no image drawn', () => {
    const ctx = makeCtx();
    drawPlainBackground(ctx, 'green');
    expect(ctx.names()).toContain('createRadialGradient');
    expect(ctx.names()).toContain('fillRect');
    expect(ctx.names()).toContain('strokeRect');
    expect(ctx.names()).not.toContain('drawImage');
    const fills = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(fills).toContain('GREEN');
  });

  it('labels the neutral state START and falls back for an unknown state', () => {
    const start = makeCtx();
    drawPlainBackground(start, 'start');
    expect(start.calls.filter((c) => c[0] === 'fillText').map((c) => c[1])).toContain('START');
    const unknown = makeCtx();
    drawPlainBackground(unknown, 'chartreuse');
    expect(unknown.calls.filter((c) => c[0] === 'fillText').map((c) => c[1])).toContain('START');
  });
});

describe('renderStage', () => {
  const thresholds = PRESETS.prepared;
  const images = { start: { width: 1 }, green: { width: 1 }, red: { width: 1 } };
  const fgCanvas = { width: 1280, height: 720 };

  it('draws background + speaker cover when idle with a ready video', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images,
      mode: 'idle',
      elapsed: 0,
      thresholds,
      nowMs: 0,
      videoReady: true,
      fgCanvas,
    });
    expect(ctx.names()).toContain('drawImage');
    // clock badge path also runs while idle
    expect(ctx.names()).toContain('fillText');
  });

  it('paints the plain flood when the branded art has not loaded', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images: {},
      mode: 'idle',
      elapsed: 0,
      thresholds,
      nowMs: 0,
      videoReady: false,
      fgCanvas,
    });
    // The state color still reads correctly instead of a flat neutral fill.
    expect(ctx.names()).toContain('createRadialGradient');
    expect(ctx.names()).not.toContain('drawImage');
  });

  it('draws the big timer while running', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images,
      mode: 'running',
      elapsed: 310,
      thresholds,
      nowMs: 0,
      videoReady: true,
      fgCanvas,
    });
    const fills = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(fills).toContain('5:10');
  });

  it('paints the plain background instead of the branded art', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images,
      theme: 'plain',
      mode: 'running',
      elapsed: 310,
      thresholds,
      nowMs: 0,
      videoReady: true,
      fgCanvas,
    });
    // No background JPEG is composited, but the timing readouts still render.
    expect(ctx.names()).not.toContain('drawImage');
    const fills = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(fills).toContain('5:10');
    expect(fills).toContain('GREEN');
  });

  it('keeps the segmented speaker on the plain background while idle', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images,
      theme: 'plain',
      mode: 'idle',
      elapsed: 0,
      thresholds,
      nowMs: 0,
      videoReady: true,
      fgCanvas,
    });
    // The only drawImage is the speaker; the background came from the painter.
    expect(ctx.calls.filter((c) => c[0] === 'drawImage')).toHaveLength(1);
  });

  it('adds the overtime pulse while running past red+margin', () => {
    const ctx = makeCtx();
    renderStage(ctx, {
      images,
      mode: 'running',
      elapsed: 500,
      thresholds,
      nowMs: 1000,
      videoReady: true,
      fgCanvas,
    });
    const fillRects = ctx.calls.filter((c) => c[0] === 'fillRect');
    expect(fillRects.length).toBeGreaterThan(0);
  });
});
