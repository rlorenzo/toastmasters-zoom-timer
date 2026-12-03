// Toastmasters Zoom Timer — pure logic and compositing core.
//
// Everything here is free of live I/O and module-level DOM: functions take their
// canvas context, storage, or media devices as parameters. That keeps the timing
// math, settings parsing, keyboard mapping, camera fallback, and stage compositing
// unit-testable with plain stubs (no jsdom canvas), while app.js stays a thin shell.

// ---------- Constants ----------
export const STATES = ['start', 'green', 'yellow', 'red'];

export const PRESETS = {
  'table-topics': { green: 60, yellow: 90, red: 120 },
  evaluation: { green: 120, yellow: 150, red: 180 },
  'general-evaluator': { green: 180, yellow: 240, red: 300 },
  'ice-breaker': { green: 240, yellow: 300, red: 360 },
  prepared: { green: 300, yellow: 360, red: 420 },
  'long-speech': { green: 480, yellow: 540, red: 600 },
};
export const PRESET_KEYS = [
  'table-topics',
  'evaluation',
  'general-evaluator',
  'ice-breaker',
  'prepared',
  'long-speech',
];
export const DEFAULT_PRESET = 'prepared';

// Human-readable category names for the on-stage timing-rules header.
const PRESET_LABELS = {
  'table-topics': 'Table Topics',
  evaluation: 'Evaluation',
  'general-evaluator': 'General Evaluator',
  'ice-breaker': 'Ice Breaker',
  prepared: 'Prepared Speech',
  'long-speech': 'Long Speech',
  custom: 'Custom',
};

// ---------- Themes ----------
// 'toastmasters' composites onto the official branded backgrounds in images/.
// 'plain' paints the same stoplight states procedurally — same colors, same
// timing readouts, no Toastmasters logo or wordmark — so the timer can be used
// outside a club meeting.
export const THEMES = ['toastmasters', 'plain'];
export const DEFAULT_THEME = 'toastmasters';

export function isTheme(v) {
  return THEMES.includes(v);
}

export function presetDisplayName(preset) {
  return PRESET_LABELS[preset] || PRESET_LABELS.custom;
}

// Speaker compositing region inside the 1920x1080 stage — spans from just below
// the logo/label bar all the way down to the very bottom edge of the whole frame
// (y=1080), so the speaker is planted on the floor of the entire output, not just
// the decorative inner border. Internal to the compositor.
const SPEAKER_ZONE = { x: 140, y: 200, w: 1640, h: 880 };
const CLOCK_BADGE = { x: 48, y: 960, w: 280, h: 80, r: 16 };

// Big-timer zone — same width as the speaker zone but centered on the stage's
// vertical midpoint (y=540), so the running clock reads as the middle of the
// frame instead of riding low where the speaker stands. Exported so the video
// generator's "center" layout stays identical to the app.
export const TIMER_ZONE = { x: 140, y: 100, w: 1640, h: 880 };

// Timing-rules header — right-aligned in the top bar opposite the logo, clearing
// the baked-in state label that lives top-left on the colored backgrounds.
const RULES_HEADER = { rightX: 1764, centerY: 120 };

// Chip background + ink per threshold (signal-color convention, legible on any
// flood background).
const CHIP_STYLE = {
  green: { bg: '#2b9e3f', ink: '#04210b' },
  yellow: { bg: '#e8c84a', ink: '#241f00' },
  red: { bg: '#e0443e', ink: '#ffffff' },
};

// Plain-theme palette: one flood color per state, painted as a soft radial so the
// frame has the same depth as the branded art without carrying any of its marks.
// `glow` is the lit center, `base` the outer edge, `ink` the state label on top.
const PLAIN_BG = {
  start: { glow: '#2c3646', base: '#12161d', ink: 'rgba(255,255,255,0.82)' },
  green: { glow: '#22a745', base: '#0f5f26', ink: 'rgba(255,255,255,0.92)' },
  yellow: { glow: '#edc72c', base: '#a8860a', ink: 'rgba(36,31,0,0.86)' },
  red: { glow: '#d6362f', base: '#821c18', ink: 'rgba(255,255,255,0.92)' },
};

// Inset frame drawn on the plain backgrounds, echoing the branded art's inner
// border so the stage still reads as a composed frame rather than a flat fill.
const PLAIN_FRAME = { inset: 40, width: 14 };

// The branded backgrounds bake GREEN/YELLOW/RED into the art; the plain theme
// draws the equivalent label itself. The neutral state has no color name, so it
// reuses START — the same word the sidebar badge and stateLabel() use for it.
const PLAIN_STATE_LABELS = {
  start: 'START',
  green: 'GREEN',
  yellow: 'YELLOW',
  red: 'RED',
};

const OVERTIME_MARGIN = 30; // grace seconds after red; overtime starts one second later
const STAGE_W = 1920;
const STAGE_H = 1080;

// Canvas can't read CSS custom properties, so the on-stage readouts carry their
// own font family, kept close to --font-mono / --font-display in styles.css.
const MONO_FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const UI_FONT =
  'Montserrat, "Source Sans 3", system-ui, -apple-system, "Segoe UI", Arial, sans-serif';

export const LS = {
  cameraId: 'tmtimer.cameraId',
  preset: 'tmtimer.preset',
  customTimes: 'tmtimer.customTimes',
  bell: 'tmtimer.bell',
  theme: 'tmtimer.theme',
};

const MSS_REGEX = /^(\d+):([0-5]?\d)$/;

// Bell tone per state, in Hz. null = no bell for that state.
const BELL_FREQ = { green: 440, yellow: 660, red: 880 };

// Keyboard shortcuts as data (no branchy switch). Digits 1-5 are handled
// separately as preset selection.
const KEY_ACTIONS = {
  ' ': 'toggle',
  r: 'reset',
  R: 'reset',
  h: 'stage-clean',
  H: 'stage-clean',
  b: 'bell',
  B: 'bell',
  '?': 'help',
  '/': 'help',
  l: 'theme',
  L: 'theme',
};

// ---------- Time parsing / formatting ----------
export function parseTime(s) {
  // "m:ss" -> seconds; returns NaN on bad input.
  if (typeof s !== 'string') return NaN;
  const m = MSS_REGEX.exec(s.trim());
  if (!m) return NaN;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export function formatTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60);
  const ss = (sec % 60).toString().padStart(2, '0');
  return `${m}:${ss}`;
}

// ---------- Timing state ----------
export function activeThresholds(preset, customTimes) {
  return preset === 'custom' ? customTimes : PRESETS[preset];
}

export function computeState(elapsed, thresholds) {
  if (elapsed < thresholds.green) return 'start';
  if (elapsed < thresholds.yellow) return 'green';
  if (elapsed < thresholds.red) return 'yellow';
  return 'red';
}

// The margin is the last qualifying second, not the first overtime one: a Table
// Topics speaker (red 2:00) is still in the green-to-red window through 2:30 and
// only goes overtime at 2:31. Compare the displayed (floored) clock so a
// fractional 2:30.4 still reads as 2:30.
export function isOvertime(elapsed, thresholds) {
  return Math.floor(elapsed) > thresholds.red + OVERTIME_MARGIN;
}

// ---------- Settings ----------
// Shared threshold check used for both form input (parsed from "m:ss" strings)
// and persisted settings (already numbers from JSON): finite, non-negative,
// and strictly increasing green < yellow < red.
function validateThresholdValues(green, yellow, red) {
  if (!Number.isFinite(green) || !Number.isFinite(yellow) || !Number.isFinite(red)) {
    return { ok: false, error: 'Use m:ss (e.g. 1:30).' };
  }
  if (!(green >= 0 && green < yellow && yellow < red)) {
    return { ok: false, error: 'Green < Yellow < Red.' };
  }
  return { ok: true, value: { green, yellow, red } };
}

// Validate three "m:ss" custom-threshold strings. Returns the parsed seconds on
// success, or an error message describing the first problem.
export function validateCustomTimes(greenStr, yellowStr, redStr) {
  const green = parseTime(greenStr || '');
  const yellow = parseTime(yellowStr || '');
  const red = parseTime(redStr || '');
  return validateThresholdValues(green, yellow, red);
}

// Read and validate persisted settings from a `getItem(key) -> string|null`
// function (localStorage-compatible). Returns only the fields that are present
// and valid, so callers can merge over their defaults.
export function readSettings(getItem) {
  const out = {};
  try {
    const preset = getItem(LS.preset);
    if (preset && (PRESETS[preset] || preset === 'custom')) out.preset = preset;
    const rawCustom = getItem(LS.customTimes);
    if (rawCustom) {
      const parsed = JSON.parse(rawCustom);
      if (parsed) {
        const result = validateThresholdValues(parsed.green, parsed.yellow, parsed.red);
        if (result.ok) out.customTimes = result.value;
      }
    }
    out.bellEnabled = getItem(LS.bell) === '1';
    const theme = getItem(LS.theme);
    if (isTheme(theme)) out.theme = theme;
  } catch {
    /* corrupt storage -> fall back to defaults */
  }
  return out;
}

// ---------- Bell ----------
export function bellForTransition(prevState, newState, enabled) {
  if (!enabled || prevState === newState) return null;
  return BELL_FREQ[newState] ?? null;
}

// ---------- State label ----------
// The HTML state badge shows a label and a data-state attribute the CSS keys
// color off of. "start" carries no data-state (neutral).
export function stateLabel(state, overtime) {
  const label = overtime ? 'OVERTIME' : state.toUpperCase();
  const dataState = overtime ? 'overtime' : state === 'start' ? '' : state;
  return { label, dataState };
}

// ---------- Keyboard ----------
// Map a key to an action name, or null if unbound. Digits 1-6 select a preset.
export function keyAction(key) {
  if (key >= '1' && key <= '6') return `preset:${parseInt(key, 10) - 1}`;
  return KEY_ACTIONS[key] ?? null;
}

// Whether a keydown should be ignored because focus is in a text field or a
// modifier is held.
export function shouldIgnoreKey(activeEl, event) {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (!activeEl) return false;
  return (
    activeEl.tagName === 'INPUT' ||
    activeEl.tagName === 'TEXTAREA' ||
    activeEl.isContentEditable === true
  );
}

// ---------- Camera ----------
export function buildVideoConstraints(deviceId) {
  return {
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      aspectRatio: { ideal: 16 / 9 },
      deviceId: deviceId ? { exact: deviceId } : undefined,
    },
    audio: false,
  };
}

// Request a camera stream, falling back to the default device when a pinned
// deviceId no longer matches an available camera (IDs can rotate across browser
// restarts, which throws Overconstrained/NotFound). `onDropPin` is invoked when
// the stale pin is abandoned so callers can forget it.
export async function getUserMediaWithFallback(mediaDevices, deviceId, onDropPin) {
  try {
    return await mediaDevices.getUserMedia(buildVideoConstraints(deviceId));
  } catch (e) {
    if (deviceId && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
      onDropPin?.();
      return await mediaDevices.getUserMedia(buildVideoConstraints(undefined));
    }
    throw e;
  }
}

export function cameraErrorMessage(e) {
  if (e?.name === 'NotAllowedError') {
    return 'Camera permission denied. Allow access in browser settings and reload.';
  }
  if (e?.name === 'NotFoundError') {
    return 'No camera found. Connect a webcam and reload.';
  }
  return `Camera error: ${e?.message || e?.name}`;
}

// ---------- Segmentation ----------
// Write a binary alpha channel into an RGBA pixel buffer from a multiclass
// category mask: class 0 is background (alpha 0), anything else is person
// (alpha 255). `pixels` is mutated in place and returned.
export function buildMaskAlpha(catData, pixels) {
  for (let i = 0, j = 3; i < catData.length; i++, j += 4) {
    pixels[j] = catData[i] === 0 ? 0 : 255;
  }
  return pixels;
}

// ---------- Compositor ----------
export function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Aspect-preserving cover fit centered in `zone`. Fallback used until a person
// silhouette has been detected; once one is, drawSpeakerFramed takes over.
export function drawSpeakerCover(ctx, src, zone) {
  const sw = src.width;
  const sh = src.height;
  if (!sw || !sh) return;
  const zr = zone.w / zone.h;
  const sr = sw / sh;
  let sx, sy, sxw, syh;
  if (sr > zr) {
    // Source wider than zone — crop sides.
    syh = sh;
    sxw = sh * zr;
    sx = (sw - sxw) / 2;
    sy = 0;
  } else {
    // Source taller — crop top/bottom.
    sxw = sw;
    syh = sw / zr;
    sx = 0;
    sy = (sh - syh) / 2;
  }
  ctx.drawImage(src, sx, sy, sxw, syh, zone.x, zone.y, zone.w, zone.h);
}

// Bounding box (normalized 0..1) of the person pixels in a multiclass category
// mask: class 0 is background, anything else is person. Returns null when no
// person is present. Lets the compositor frame the speaker by their actual
// silhouette rather than the raw camera frame, which may show desk/room below.
export function personBoundingBox(catData, w, h) {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let row = 0; row < h; row++) {
    const off = row * w;
    for (let col = 0; col < w; col++) {
      if (catData[off + col] !== 0) {
        minX = Math.min(minX, col);
        maxX = Math.max(maxX, col);
        minY = Math.min(minY, row);
        maxY = Math.max(maxY, row);
      }
    }
  }
  if (maxX < 0) return null;
  return {
    x: minX / w,
    y: minY / h,
    w: (maxX - minX + 1) / w,
    h: (maxY - minY + 1) / h,
  };
}

// Exponential blend between the previous and next boxes so the framing eases
// rather than jumping as the silhouette wobbles frame to frame. Keeps the last
// good box when the person is momentarily lost (next is null).
export function smoothBox(prev, next, alpha = 0.15) {
  if (!next) return prev;
  if (!prev) return next;
  const f = (a, b) => a + (b - a) * alpha;
  return {
    x: f(prev.x, next.x),
    y: f(prev.y, next.y),
    w: f(prev.w, next.w),
    h: f(prev.h, next.h),
  };
}

// Draw the segmented speaker scaled so their silhouette fills `fill` of the zone
// height, horizontally centered, with their feet/torso planted on the floor of
// the zone (no gap beneath). `box` is the normalized person bounding box within
// `src`. Overflow is clipped to the zone so nothing paints over the frame.
export function drawSpeakerFramed(ctx, src, zone, box, opts = {}) {
  const sw = src.width;
  const sh = src.height;
  if (!sw || !sh || !box) return;
  const { fill = 0.92, minScale = 0.4, maxScale = 2.6, bottomMargin = 0 } = opts;
  const bw = box.w * sw;
  const bh = box.h * sh;
  if (bw <= 0 || bh <= 0) return;

  // Fill the zone height, but never let the silhouette overflow the zone width,
  // and keep the zoom within sane bounds.
  let s = (zone.h * fill) / bh;
  s = Math.min(s, zone.w / bw);
  s = Math.max(minScale, Math.min(maxScale, s));

  const personCx = (box.x + box.w / 2) * sw;
  const personBottom = (box.y + box.h) * sh;
  const dx = zone.x + zone.w / 2 - s * personCx;
  const dy = zone.y + zone.h - bottomMargin - s * personBottom;

  ctx.save();
  ctx.beginPath();
  ctx.rect(zone.x, zone.y, zone.w, zone.h);
  ctx.clip();
  ctx.drawImage(src, dx, dy, sw * s, sh * s);
  ctx.restore();
}

// The backgrounds flood the whole frame with the state color and bake in their
// own GREEN/YELLOW/RED label, so the timer is rendered white (legible on every
// flood color) with a dark outline + shadow. Overtime has no dedicated
// background, so we surface an explicit "OVERTIME" label.
export function drawBigTimer(ctx, zone, text, overtime) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const centerX = zone.x + zone.w / 2;
  const centerY = zone.y + zone.h / 2;

  let timerFontSize = Math.floor(zone.h * 0.7);
  ctx.font = `700 ${timerFontSize}px ${MONO_FONT}`;
  const maxWidth = zone.w * 0.9;
  const measured = ctx.measureText(text).width;
  if (measured > maxWidth) {
    timerFontSize = Math.floor(timerFontSize * (maxWidth / measured));
    ctx.font = `700 ${timerFontSize}px ${MONO_FONT}`;
  }

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = timerFontSize * 0.06;
  ctx.shadowOffsetY = timerFontSize * 0.02;
  ctx.lineWidth = Math.max(2, timerFontSize * 0.03);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.strokeText(text, centerX, centerY);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, centerX, centerY);

  if (overtime) {
    // The label hangs below the digits, offset from their rendered size, so the
    // clock keeps its centered position when overtime kicks in.
    const labelFontSize = Math.floor(zone.h * 0.12);
    const labelCenterY = centerY + timerFontSize * 0.5 + labelFontSize * 0.6;
    ctx.font = `800 ${labelFontSize}px ${MONO_FONT}`;
    ctx.lineWidth = Math.max(2, labelFontSize * 0.06);
    ctx.strokeText('OVERTIME', centerX, labelCenterY);
    ctx.fillStyle = '#fff';
    ctx.fillText('OVERTIME', centerX, labelCenterY);
  }

  ctx.restore();
}

// Draw the speech category + Green/Yellow/Red threshold chips, right-aligned in
// the stage's top bar. Gives the audience the timing rules at a glance without
// crowding the logo or the baked-in state label. `label` is optional; the chips
// render from `thresholds` alone. `state` picks the label ink: white reads on
// every flood except yellow, which gets the same dark ink as its state label.
export function drawTimingRules(ctx, opts) {
  const {
    label,
    thresholds,
    state,
    rightX = RULES_HEADER.rightX,
    centerY = RULES_HEADER.centerY,
  } = opts;
  if (!thresholds) return;

  const catFont = `700 36px ${UI_FONT}`;
  const chipFont = `700 30px ${MONO_FONT}`;
  const chipH = 50;
  const chipPadX = 16;
  const chipGap = 12;
  const catGap = 24;

  const chips = [
    { ...CHIP_STYLE.green, text: formatTime(thresholds.green) },
    { ...CHIP_STYLE.yellow, text: formatTime(thresholds.yellow) },
    { ...CHIP_STYLE.red, text: formatTime(thresholds.red) },
  ];

  ctx.save();
  ctx.textBaseline = 'middle';

  // Measure the whole group so it can hang off the right edge.
  ctx.font = chipFont;
  const chipWidths = chips.map((c) => ctx.measureText(c.text).width + chipPadX * 2);
  ctx.font = catFont;
  const catWidth = label ? ctx.measureText(label).width : 0;
  const total =
    (label ? catWidth + catGap : 0) +
    chipWidths.reduce((a, w) => a + w, 0) +
    chipGap * (chips.length - 1);

  let x = rightX - total;

  if (label) {
    // Own save/restore so the drop shadow doesn't bleed onto the chips.
    ctx.save();
    ctx.font = catFont;
    ctx.textAlign = 'left';
    if (state === 'yellow') {
      ctx.fillStyle = PLAIN_BG.yellow.ink;
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#ffffff';
    }
    ctx.fillText(label, x, centerY);
    ctx.restore();
    x += catWidth + catGap;
  }

  ctx.font = chipFont;
  ctx.textAlign = 'center';
  for (let i = 0; i < chips.length; i++) {
    const w = chipWidths[i];
    drawRoundedRect(ctx, x, centerY - chipH / 2, w, chipH, chipH / 2);
    ctx.fillStyle = chips[i].bg;
    ctx.fill();
    ctx.fillStyle = chips[i].ink;
    ctx.fillText(chips[i].text, x + w / 2, centerY + 1);
    x += w + chipGap;
  }

  ctx.restore();
}

// Paint one plain (logo-free) background: radial flood in the state's color, an
// inset frame, and the state name in the top-left bar — the same information the
// branded art bakes into its own image, minus the Toastmasters marks. Exported so
// the video generator renders the identical frame.
export function drawPlainBackground(ctx, state) {
  const c = PLAIN_BG[state] || PLAIN_BG.start;

  ctx.save();
  const grad = ctx.createRadialGradient(
    STAGE_W / 2,
    STAGE_H * 0.42,
    0,
    STAGE_W / 2,
    STAGE_H * 0.42,
    STAGE_W * 0.62
  );
  grad.addColorStop(0, c.glow);
  grad.addColorStop(1, c.base);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  const { inset, width } = PLAIN_FRAME;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = width;
  ctx.strokeRect(
    inset + width / 2,
    inset + width / 2,
    STAGE_W - (inset + width / 2) * 2,
    STAGE_H - (inset + width / 2) * 2
  );

  ctx.font = `700 34px ${UI_FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = c.ink;
  ctx.fillText(PLAIN_STATE_LABELS[state] || PLAIN_STATE_LABELS.start, 96, RULES_HEADER.centerY);
  ctx.restore();
}

// Composite one full stage frame onto `ctx`. All inputs are passed in so this is
// pure with respect to a recording-stub context:
//   { images, theme, mode, elapsed, thresholds, presetLabel, nowMs, videoReady,
//     fgCanvas, personBox }
export function renderStage(ctx, opts) {
  const {
    images,
    theme = DEFAULT_THEME,
    mode,
    elapsed,
    thresholds,
    presetLabel,
    nowMs,
    videoReady,
    fgCanvas,
    personBox,
  } = opts;

  // Background — branded art, or the procedural logo-free flood.
  const state = mode === 'idle' ? 'start' : computeState(elapsed, thresholds);
  const bg = theme === 'plain' ? null : images[state];
  if (bg) {
    ctx.drawImage(bg, 0, 0, STAGE_W, STAGE_H);
  } else {
    // Either the plain theme, or the branded art for this state isn't in hand
    // yet (still loading after a switch back, or its fetch failed). Painting the
    // flood keeps the stage showing the right timing color either way, which a
    // flat neutral fill would not.
    drawPlainBackground(ctx, state);
  }

  // Once the timer starts the focus shifts to the clock: the speaker zone shows
  // a giant readout instead of the segmented webcam.
  const showBigTimer = mode !== 'idle';
  const overtime = showBigTimer && isOvertime(elapsed, thresholds);

  if (showBigTimer) {
    drawBigTimer(ctx, TIMER_ZONE, formatTime(elapsed), overtime);
  } else if (videoReady && fgCanvas.width) {
    // Prefer silhouette-aware framing (speaker planted on the floor, no gap);
    // fall back to a plain cover fit until a person is detected.
    if (personBox) drawSpeakerFramed(ctx, fgCanvas, SPEAKER_ZONE, personBox);
    else drawSpeakerCover(ctx, fgCanvas, SPEAKER_ZONE);
  }

  // Timing-rules header — drawn over the background in every mode for constant
  // audience context.
  drawTimingRules(ctx, { label: presetLabel, thresholds, state });

  // Clock badge — only shown while the big timer is not taking the stage.
  if (!showBigTimer) {
    const cb = CLOCK_BADGE;
    ctx.save();
    drawRoundedRect(ctx, cb.x, cb.y, cb.w, cb.h, cb.r);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `600 60px ${MONO_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatTime(elapsed), cb.x + cb.w / 2, cb.y + cb.h / 2 + 2);
    ctx.restore();
  }

  // Overtime pulse
  if (mode === 'running' && isOvertime(elapsed, thresholds)) {
    const t = nowMs / 1000;
    const alpha = 0.1 + 0.1 * Math.sin(t * Math.PI * 4);
    ctx.fillStyle = `rgba(255,0,0,${alpha})`;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
  }
}
