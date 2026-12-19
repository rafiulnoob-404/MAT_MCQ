/* Hand Calculation — a small floating scratch pad for hand-written maths.
 *
 * Deliberately simple: there is no zoom and no panning. The paper itself grows
 * and shrinks with + and −, so there is always room for the next line, and the
 * grid grows with it so the writing stays comfortable. Five paper styles can be
 * swapped with one tap.
 *
 * Three offscreen layers keep it fast and safe:
 *   paperLayer — paper colour + grid/pattern, redrawn only when it changes
 *   inkLayer   — the committed handwriting; the eraser cuts only this layer,
 *                so erasing can never damage the grid behind it
 *   liveLayer  — the stroke under the pen, redrawn from scratch each frame so
 *                it can keep reshaping without leaving anything behind
 * A frame is a few bitmap blits of the region that changed, which stays cheap
 * even mid-scribble.
 */
(() => {
  const fab = document.getElementById('pad-fab');
  const panel = document.getElementById('pad-panel');
  const canvas = document.getElementById('pad-canvas');
  const stage = canvas && canvas.parentElement;
  if (!fab || !panel || !canvas || !stage) return;

  const ctx = canvas.getContext('2d');
  const backdrop = document.getElementById('pad-backdrop');
  const head = panel.querySelector('.pad-head');
  const bar = panel.querySelector('.pad-bar');
  const STORE_KEY = 'pad.v1';
  const MAX_UNDO = 120;

  /* Paper size steps as a share of the tallest paper that still fits, so the
     + / - buttons keep working on any screen instead of hitting a ceiling on
     the first tap. The default sits close to the old fixed height. */
  const SIZES = [0.5, 0.625, 0.75, 0.875, 0.97];
  const BASE_INDEX = 2;
  const REF = SIZES[BASE_INDEX];   // the size shown as 100 %
  const PAPERS = ['plain', 'grid', 'ruled', 'dots', 'graph'];

  let open = false;
  let color = '#111827';
  let size = 4;
  // Pen styles, as on a Galaxy Note: three solids plus a dashed and a dotted nib.
  // The solid ones carry their own width; the patterned ones reuse the last one.
  const STYLES = {
    thin: { size: 2, pattern: 'solid' },
    medium: { size: 4, pattern: 'solid' },
    thick: { size: 7, pattern: 'solid' },
    dashed: { pattern: 'dashed' },
    dotted: { pattern: 'dotted' }
  };
  let penStyle = 'medium';
  let straighten = false;
  let erasing = false;
  let paper = 'grid';
  let strokes = [];          // committed strokes in CSS pixels
  let ops = [];              // undo history: {type:'add'} | {type:'clear', strokes}
  let current = null;        // stroke being drawn
  let drawingId = null;      // pointer that owns the ink stroke
  let w = 0, h = 0, dpr = 1;
  let baseH = 0;             // reference paper height (the 100 % level)
  let maxH = 0;              // tallest the paper may get in this viewport
  let ladderIdx = BASE_INDEX;
  let raf = 0, fitTimer = 0, rectCache = null, tipTimer = 0;

  /* offscreen layers, sized in device pixels like the visible canvas */
  const paperLayer = document.createElement('canvas');
  const inkLayer = document.createElement('canvas');
  const pctx = paperLayer.getContext('2d');
  const ictx = inkLayer.getContext('2d');

  /* ---------- prefs ---------- */
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    if (typeof saved.color === 'string' && /^#[0-9a-f]{6}$/i.test(saved.color)) color = saved.color;
    if (STYLES[saved.style]) penStyle = saved.style;
    if (STYLES[penStyle].size) size = STYLES[penStyle].size;
    else if ([2, 4, 7].includes(saved.size)) size = saved.size;
    if (typeof saved.straighten === 'boolean') straighten = saved.straighten;
    if (PAPERS.includes(saved.paper)) paper = saved.paper;
    if (Number.isInteger(saved.scale) && saved.scale >= 0 && saved.scale < SIZES.length) ladderIdx = saved.scale;
  } catch (_) { /* storage can be unavailable; defaults are fine */ }

  const savePrefs = () => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        color, size, paper, scale: ladderIdx, style: penStyle, straighten
      }));
    } catch (_) {}
  };

  /* ---------- theme ---------- */
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  // Ink keeps its real colour on both themes, so the dark theme only brightens
  // dark inks slightly to stay readable on the dark paper. The stored colour is
  // never changed — this is a paint-time adjustment only.
  const paintColor = (hex) => {
    if (!isDark()) return hex;
    const n = parseInt(hex.slice(1), 16);
    const r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (lum > 0.35) return hex;              // already bright enough
    const mix = (v) => Math.round(v * 0.45 + 255 * 0.55);
    return '#' + [mix(r), mix(g), mix(b)].map(v => v.toString(16).padStart(2, '0')).join('');
  };
  const cssVar = (name, fallback) => {
    const v = getComputedStyle(stage).getPropertyValue(name).trim();
    return v || fallback;
  };

  /* ---------- geometry ---------- */
  const effScale = () => (baseH && h ? h / baseH : 1);   // 100 % at the default size
  // Pen width follows the paper so bigger squares get a pen that matches them,
  // without ever turning into a slab on the smallest setting.
  const pattern = () => STYLES[penStyle].pattern;
  const penWidth = () => size * Math.max(0.72, Math.min(1.45, Math.pow(effScale(), 0.5)));
  const eraserWidth = () => Math.max(12, size * 4) * Math.max(0.75, Math.min(1.25, Math.pow(effScale(), 0.35)));

  /* ---------- paper ---------- */
  const paintPaper = () => {
    const W = canvas.width, H = canvas.height;
    paperLayer.width = W;
    paperLayer.height = H;
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, W, H);
    pctx.fillStyle = cssVar('--pad-paper', '#fffdf8');
    pctx.fillRect(0, 0, W, H);
    if (paper === 'plain') return;

    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const minor = cssVar('--pad-grid', 'rgba(64,70,120,.16)');
    const major = cssVar('--pad-line', 'rgba(64,70,120,.32)');
    const accent = cssVar('--pad-accent', 'rgba(91,20,32,.34)');
    const s = Math.max(0.5, effScale());
    const cell = 22 * s;

    pctx.lineWidth = 1;
    const crisp = (v) => Math.round(v) + 0.5;

    if (paper === 'grid') {
      const big = cell * 5;
      if (cell >= 5) {
        pctx.strokeStyle = minor;
        pctx.beginPath();
        for (let x = cell; x < w; x += cell) { pctx.moveTo(crisp(x), 0); pctx.lineTo(crisp(x), h); }
        for (let y = cell; y < h; y += cell) { pctx.moveTo(0, crisp(y)); pctx.lineTo(w, crisp(y)); }
        pctx.stroke();
      }
      pctx.strokeStyle = major;
      pctx.beginPath();
      for (let x = big; x < w; x += big) { pctx.moveTo(crisp(x), 0); pctx.lineTo(crisp(x), h); }
      for (let y = big; y < h; y += big) { pctx.moveTo(0, crisp(y)); pctx.lineTo(w, crisp(y)); }
      pctx.stroke();
      return;
    }

    if (paper === 'ruled') {
      // horizontal guide lines plus a single margin rule down the left side
      const gap = 30 * s;
      pctx.strokeStyle = minor;
      pctx.beginPath();
      for (let y = gap; y < h; y += gap) { pctx.moveTo(0, crisp(y)); pctx.lineTo(w, crisp(y)); }
      pctx.stroke();
      const mx = Math.round(34 * s) + 0.5;
      pctx.strokeStyle = accent;
      pctx.beginPath();
      pctx.moveTo(mx, 0);
      pctx.lineTo(mx, h);
      pctx.stroke();
      return;
    }

    if (paper === 'dots') {
      const gap = 22 * s;
      pctx.fillStyle = major;
      const r = Math.max(0.8, Math.min(1.5, 1.05 * s));
      for (let y = gap; y < h; y += gap) {
        for (let x = gap; x < w; x += gap) {
          pctx.beginPath();
          pctx.arc(x, y, r, 0, Math.PI * 2);
          pctx.fill();
        }
      }
      return;
    }

    // graph: a fine square mesh with a stronger line every fifth row/column
    const fine = Math.max(6, 11 * s);
    const coarse = fine * 5;
    pctx.strokeStyle = minor;
    pctx.beginPath();
    for (let x = fine; x < w; x += fine) { pctx.moveTo(crisp(x), 0); pctx.lineTo(crisp(x), h); }
    for (let y = fine; y < h; y += fine) { pctx.moveTo(0, crisp(y)); pctx.lineTo(w, crisp(y)); }
    pctx.stroke();
    pctx.strokeStyle = accent;
    pctx.beginPath();
    for (let x = coarse; x < w; x += coarse) { pctx.moveTo(crisp(x), 0); pctx.lineTo(crisp(x), h); }
    for (let y = coarse; y < h; y += coarse) { pctx.moveTo(0, crisp(y)); pctx.lineTo(w, crisp(y)); }
    pctx.stroke();
  };

  /* ---------- ink ---------- */
  // Three bitmaps: paper, committed ink and the stroke currently under the pen.
  // The live stroke is redrawn from scratch on every frame, so the line can keep
  // reshaping while it is written.
  //
  // The ink itself is an S-Pen style band rather than a stroked polyline: the
  // centreline is resampled every ~1.2 px, every sample carries a width taken
  // from the force of the nib, and the outline of that width is filled as one
  // closed polygon with round caps. That is what lets a stroke swell under
  // pressure, thin into a fast flick, and taper at the ends — a single
  // lineWidth could only ever draw one constant thickness.
  const liveLayer = document.createElement('canvas');
  const lctx = liveLayer.getContext('2d');

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const paintStyle = (c, s) => {
    c.save();
    c.globalCompositeOperation = s.e ? 'destination-out' : 'source-over';
    c.fillStyle = paintColor(s.c);
    c.lineCap = 'round';
    c.lineJoin = 'round';
  };

  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  /* Width along a stroke. A real S-Pen line swells where the nib is pressed and
     thins on a quick flick, so force drives the width here too; the eraser is
     the one ink that keeps a constant width. */
  const widthOf = (s, i) => {
    if (s.e) return Math.max(0.6, s.w);
    const v = s.pv && s.pv[i] != null ? clamp(s.pv[i], 0, 1) : 0.75;
    // ~3x between a feather touch and a firm press, the range an S-Pen nib has
    return Math.max(0.5, s.w * (0.45 + 1.05 * v));
  };

  /* Force changes are smoothed twice over, first across the samples and then
     again while the spine is resampled, so the outline flows instead of
     stepping at every sample. */
  const smoothWidths = (s) => {
    const n = s.p.length, wv = new Array(n);
    for (let i = 0; i < n; i++) wv[i] = widthOf(s, i);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n - 1; i++) wv[i] = (wv[i - 1] + 2 * wv[i] + wv[i + 1]) / 4;
    }
    return wv;
  };

  /* The centreline is the same midpoint-quadratic spline as before, but it is
     resampled every ~1.2 px and each sample carries a width. Dense samples are
     what let the edges of the ink stay smooth even when the pointer only sent a
     few far-apart points (a fast flick). */
  /* A deliberate corner — the pen changing direction by ~70 degrees or more
     between two samples — has to survive. The midpoint spline otherwise cuts it
     off across a whole sample spacing, which is what turns a written angle into
     a soft blob. Corners split the stroke into separate spline runs, so the
     curve meets the angle exactly. */
  const cornerIndices = (p) => {
    const n = p.length;
    if (n < 5) return [];
    // turn taken at every sample, then only spikes that stand out from their own
    // neighbourhood count: constant curvature (a circle, a loop) is not a corner.
    const turn = new Array(n).fill(0);
    for (let i = 1; i < n - 1; i++) {
      const a = Math.atan2(p[i].y - p[i - 1].y, p[i].x - p[i - 1].x);
      const b = Math.atan2(p[i + 1].y - p[i].y, p[i + 1].x - p[i].x);
      let t = b - a;
      while (t > Math.PI) t -= Math.PI * 2;
      while (t < -Math.PI) t += Math.PI * 2;
      turn[i] = Math.abs(t);
    }
    const out = [];
    let last = -99;
    for (let i = 2; i < n - 2; i++) {
      if (turn[i] < 0.85) continue;                      // < ~49 degrees: a bend
      const around = Math.max((turn[i - 2] + turn[i - 1]) / 2, (turn[i + 1] + turn[i + 2]) / 2);
      if (turn[i] < around * 2.2 + 0.35) continue;       // a curve, not a corner
      if (i - last <= 2) { last = i; continue; }         // one corner per cluster
      out.push(i);
      last = i;
    }
    return out;
  };

  const spineOf = (s) => {
    const p = s.p, n = p.length;
    const wv = smoothWidths(s);
    const widthAt = (fi) => {
      const i = clamp(Math.floor(fi), 0, n - 1), j = Math.min(n - 1, i + 1);
      const t = clamp(fi - i, 0, 1);
      return wv[i] * (1 - t) + wv[j] * t;
    };
    const out = [];
    const pushPoint = (q, fi) => out.push({ x: q.x, y: q.y, w: widthAt(fi) });
    const pushQuad = (a, c, b, fi0, fi1) => {
      const chord = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
      const steps = clamp(Math.ceil(chord / 1.2), 4, 72);
      for (let k = 1; k <= steps; k++) {
        const u = k / steps, iu = 1 - u;
        out.push({
          x: iu * iu * a.x + 2 * iu * u * c.x + u * u * b.x,
          y: iu * iu * a.y + 2 * iu * u * c.y + u * u * b.y,
          w: widthAt(fi0 + (fi1 - fi0) * u)
        });
      }
    };
    // one spline run between corners; `out` already ends on p[a]
    const run = (a, b) => {
      if (b - a === 1) {
        pushQuad(p[a], mid(p[a], p[b]), p[b], a + 0.5, b);
        return;
      }
      for (let i = a + 1; i <= b - 1; i++) {
        const from = i === a + 1 ? p[a] : mid(p[i - 1], p[i]);
        pushQuad(from, p[i], mid(p[i], p[i + 1]), i - 0.5, i + 0.5);
      }
      // the short tail from the last midpoint to the final sample of the run
      pushQuad(mid(p[b - 1], p[b]), p[b], p[b], b - 0.5, b);
    };
    const stops = [0, ...cornerIndices(p), n - 1];
    const breaks = [];
    pushPoint(p[0], 0.5);
    for (let r = 0; r < stops.length - 1; r++) {
      const a = stops[r], b = stops[r + 1];
      run(a, b);
      if (b !== n - 1) {
        breaks.push(out.length);           // index of the corner itself
        pushPoint(p[b], b);
      }
    }
    return { pts: out, breaks };
  };

  /* A moving average over a fixed ~2.5 px of centreline: enough to swallow the
     tremor of a slow hand and the stair-stepping of a mouse, small enough that a
     deliberate sharp reversal still comes out sharp. */
  const smoothSpine = (pts, reach = 2) => {
    const n = pts.length;
    if (n < 3) return pts;
    const out = pts.map((q) => ({ ...q }));
    for (let i = 1; i < n - 1; i++) {
      const a0 = pts[i - 1], b0 = pts[i], c0 = pts[i + 1];
      let turn = Math.atan2(c0.y - b0.y, c0.x - b0.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      if (Math.abs(turn) > 0.6) continue;   // never average a corner away
      let sx = 0, sy = 0, sw = 0, k = 0;
      for (let j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j++) {
        sx += pts[j].x; sy += pts[j].y; sw += pts[j].w; k++;
      }
      out[i] = { x: sx / k, y: sy / k, w: sw / k };
    }
    return out;
  };

  /* Nib pressure ramps in and out, so the very ends of a stroke are a little
     finer than its body — the rounded, slightly tapered tip an S-Pen leaves. */
  const taperSpine = (pts, base) => {
    const n = pts.length;
    if (n < 3) return pts;
    const d = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      d[i] = d[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    const len = d[n - 1];
    if (len <= 0.01) return pts;
    const tl = Math.min(3 * base, len * 0.4);
    if (tl <= 0.01) return pts;
    const ramp = (v) => 0.55 + 0.45 * Math.min(1, v / tl);
    for (let i = 0; i < n; i++) pts[i].w *= Math.min(ramp(d[i]), ramp(len - d[i]));
    return pts;
  };

  /* On a bend tighter than the nib is wide, the inside edge of the band folds
     through itself and leaves a pinched notch. A real nib cannot lay a stroke
     wider than the turn it is making either, so the width is capped by the local
     turn radius and then smoothed again — the line narrows into the corner, the
     way a pen does. */
  const limitByCurvature = (pts) => {
    const n = pts.length;
    if (n < 3) return pts;
    const cap = new Array(n).fill(Infinity);
    for (let i = 1; i < n - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const d1 = Math.hypot(b.x - a.x, b.y - a.y);
      const d2 = Math.hypot(c.x - b.x, c.y - b.y);
      if (d1 < 1e-4 || d2 < 1e-4) continue;
      let turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      const radius = ((d1 + d2) / 2) / Math.max(1e-4, Math.abs(turn));
      cap[i] = 1.9 * radius;
    }
    for (let i = 0; i < n; i++) pts[i].w = Math.min(pts[i].w, cap[i]);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < n - 1; i++) {
        pts[i].w = Math.min(pts[i].w, (pts[i - 1].w + 2 * pts[i].w + pts[i + 1].w) / 4);
      }
    }
    for (let i = 0; i < n; i++) pts[i].w = Math.max(0.4, pts[i].w);
    return pts;
  };

  /* The filled outline of the ink: one closed polygon, left edge forward, a
     round cap, right edge back, a round cap. Filling (not stroking) is what
     makes the width vary along the stroke instead of being one lineWidth. */
  const bandPath = (c, pts) => {
    const n = pts.length;
    const L = [], R = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i > 0 ? i - 1 : 0], b = pts[i < n - 1 ? i + 1 : n - 1];
      let tx = b.x - a.x, ty = b.y - a.y;
      const l = Math.hypot(tx, ty) || 1;
      tx /= l; ty /= l;
      const hw = pts[i].w / 2;
      L.push({ x: pts[i].x - ty * hw, y: pts[i].y + tx * hw });
      R.push({ x: pts[i].x + ty * hw, y: pts[i].y - tx * hw });
    }
    const ang = (c0, q) => Math.atan2(q.y - c0.y, q.x - c0.x);
    c.beginPath();
    c.moveTo(L[0].x, L[0].y);
    for (let i = 1; i < n; i++) c.lineTo(L[i].x, L[i].y);
    const e = pts[n - 1], hwE = e.w / 2, a0 = ang(e, L[n - 1]);
    for (let k = 1; k <= 9; k++) {
      const a = a0 - (Math.PI * k) / 9;
      c.lineTo(e.x + Math.cos(a) * hwE, e.y + Math.sin(a) * hwE);
    }
    for (let i = n - 1; i >= 0; i--) c.lineTo(R[i].x, R[i].y);
    const s0 = pts[0], hw0 = s0.w / 2, a1 = ang(s0, R[0]);
    for (let k = 1; k <= 9; k++) {
      const a = a1 - (Math.PI * k) / 9;
      c.lineTo(s0.x + Math.cos(a) * hw0, s0.y + Math.sin(a) * hw0);
    }
    c.closePath();
  };

  /* Ramer-Douglas-Peucker: with "straighten lines" on, the samples are reduced
     to the corners that actually matter, so a shaky hand-drawn rule lands as a
     clean straight line while a genuine curve keeps its bend. */
  const simplifyPoints = (p, tol) => {
    if (p.length < 3) return p;
    const keep = new Array(p.length).fill(false);
    keep[0] = keep[p.length - 1] = true;
    const stack = [[0, p.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const dx = p[b].x - p[a].x, dy = p[b].y - p[a].y;
      const len = Math.hypot(dx, dy) || 1;
      let far = -1, best = tol;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((p[i].x - p[a].x) * dy - (p[i].y - p[a].y) * dx) / len;
        if (d > best) { best = d; far = i; }
      }
      if (far > 0) { keep[far] = true; stack.push([a, far], [far, b]); }
    }
    return p.filter((_, i) => keep[i]);
  };

  /* Evenly spaced round dots, for the dotted nib. */
  const dotsAlong = (pts, step) => {
    const out = [{ x: pts[0].x, y: pts[0].y, w: pts[0].w }];
    let walked = 0, next = step;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 1e-6) continue;
      while (walked + d >= next) {
        const t = (next - walked) / d;
        out.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          w: a.w + (b.w - a.w) * t
        });
        next += step;
      }
      walked += d;
    }
    return out;
  };

  /* Alternating runs of ink and paper along the centreline, for the dashed
     nib. Each run is its own rounded band, so the dashes stay crisp no matter
     how the stroke curves. */
  const patternSlices = (pts, on, off) => {
    const slices = [];
    let cur = [pts[0]], drawing = true, left = on;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 1e-6) { if (drawing) cur.push(b); continue; }
      let used = 0;
      while (used < d - 1e-6) {
        const step = Math.min(left, d - used);
        const t = (used + step) / d;
        const q = {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          w: a.w + (b.w - a.w) * t
        };
        if (drawing) cur.push(q);
        used += step;
        left -= step;
        if (left <= 1e-6) {
          if (drawing) { slices.push(cur); cur = null; }
          drawing = !drawing;
          left = drawing ? on : off;
          if (drawing) cur = [q];
        }
      }
    }
    if (drawing && cur && cur.length > 1) slices.push(cur);
    return slices;
  };

  /* Where the pen changes direction sharply the offset edges of the band cross:
     the outside gets a flat bevel, the inside folds. A nib has a round shoulder,
     so a circle of the local width is dropped on the corner — inside the same
     path, so it is one extra fill for the stroke, not one per corner. */
  const JOIN_TURN = 0.28;   // radians (~16 degrees) between samples
  const joinCircles = (c, pts) => {
    let any = false;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], d = pts[i + 1];
      const t1 = Math.atan2(b.y - a.y, b.x - a.x);
      const t2 = Math.atan2(d.y - b.y, d.x - b.x);
      let turn = t2 - t1;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      if (Math.abs(turn) < JOIN_TURN) continue;
      const r = Math.max(0.55, b.w / 2);
      c.moveTo(b.x + r, b.y);
      c.arc(b.x, b.y, r, 0, Math.PI * 2);
      any = true;
    }
    return any;
  };

  const drawStroke = (c, s) => {
    const p = s.p;
    if (!p.length) return;
    paintStyle(c, s);
    if (p.length === 1) {
      c.beginPath();
      c.arc(p[0].x, p[0].y, Math.max(0.6, widthOf(s, 0) / 2), 0, Math.PI * 2);
      c.fill();
      c.restore();
      return;
    }
    // straighten only narrows the sample list; the curve is still built from it
    let view = s;
    if (s.sr) {
      const src = simplifyPoints(p, Math.max(5, s.w * 1.7));
      const avg = s.pv && s.pv.length ? s.pv.reduce((a, b) => a + b, 0) / s.pv.length : 0.75;
      view = { ...s, p: src, pv: src.map(() => avg) };
    }
    const built = spineOf(view);
    const spine = smoothSpine(built.pts);
    const nib = s.e ? 'solid' : (s.st || 'solid');
    if (nib === 'dotted') {
      const step = Math.max(4.2, s.w * 1.55);
      for (const q of dotsAlong(spine, step)) {
        c.beginPath();
        c.arc(q.x, q.y, Math.max(0.55, q.w / 2), 0, Math.PI * 2);
        c.fill();
      }
    } else if (nib === 'dashed') {
      const on = Math.max(5.5, s.w * 2.4), off = Math.max(4, s.w * 1.7);
      for (const sl of patternSlices(spine, on, off)) {
        if (sl.length < 2) {
          const q = sl[0];
          if (q) { c.beginPath(); c.arc(q.x, q.y, Math.max(0.55, q.w / 2), 0, Math.PI * 2); c.fill(); }
          continue;
        }
        bandPath(c, limitByCurvature(sl));
        c.fill();
      }
    } else {
      const run = taperSpine(spine, s.w);
      const cuts = built.breaks.filter((i) => i > 0 && i < run.length - 1);
      let from = 0;
      for (const cut of [...cuts, run.length - 1]) {
        if (cut - from >= 1) {
          bandPath(c, run.slice(from, cut + 1));
          c.fill();
        }
        from = cut;
      }
      c.beginPath();
      if (joinCircles(c, run)) c.fill();
    }
    c.restore();
  };

  const paint = (s) => drawStroke(ictx, s);

  /* boxes, in CSS pixels, around the live stroke and the eraser segment */
  const strokeBox = (s) => {
    const p = s.p, pad = s.w * 0.9 + 3;
    let x0 = p[0].x, y0 = p[0].y, x1 = x0, y1 = y0;
    for (let i = 1; i < p.length; i++) {
      const q = p[i];
      if (q.x < x0) x0 = q.x; else if (q.x > x1) x1 = q.x;
      if (q.y < y0) y0 = q.y; else if (q.y > y1) y1 = q.y;
    }
    return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
  };
  const unionBox = (a, b) => (!a ? b : !b ? a : {
    x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1)
  });
  const pixelBox = (box) => {
    if (!box) return null;
    const x = Math.max(0, Math.floor(box.x0)), y = Math.max(0, Math.floor(box.y0));
    const x2 = Math.min(w, Math.ceil(box.x1)), y2 = Math.min(h, Math.ceil(box.y1));
    if (x2 <= x || y2 <= y) return null;
    return {
      sx: Math.floor(x * dpr), sy: Math.floor(y * dpr),
      sw: Math.max(1, Math.ceil((x2 - x) * dpr)), sh: Math.max(1, Math.ceil((y2 - y) * dpr))
    };
  };

  let livePrev = null;   // last painted live-stroke box (CSS px)
  let dirty = null;      // eraser frame box (CSS px)

  const composeArea = (b) => {
    if (!b) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(b.sx, b.sy, b.sw, b.sh);
    ctx.drawImage(paperLayer, b.sx, b.sy, b.sw, b.sh, b.sx, b.sy, b.sw, b.sh);
    ctx.drawImage(inkLayer, b.sx, b.sy, b.sw, b.sh, b.sx, b.sy, b.sw, b.sh);
    ctx.drawImage(liveLayer, b.sx, b.sy, b.sw, b.sh, b.sx, b.sy, b.sw, b.sh);
  };

  const compose = () => {
    if (!w || !h) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(paperLayer, 0, 0);
    ctx.drawImage(inkLayer, 0, 0);
    ctx.drawImage(liveLayer, 0, 0);
  };

  const clearLive = () => {
    const b = pixelBox(livePrev);
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    if (b) lctx.clearRect(b.sx, b.sy, b.sw, b.sh);
    else lctx.clearRect(0, 0, liveLayer.width, liveLayer.height);
    livePrev = null;
  };

  const drawLive = () => {
    if (!current || current.e || !w || !h) return;
    const box = unionBox(livePrev, strokeBox(current));
    const b = pixelBox(box);
    if (!b) return;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(b.sx, b.sy, b.sw, b.sh);
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawStroke(lctx, current);
    composeArea(b);
    livePrev = strokeBox(current);
  };

  const growDirty = (x, y, pad) => {
    if (!dirty) dirty = { x0: x - pad, y0: y - pad, x1: x + pad, y1: y + pad };
    else {
      if (x - pad < dirty.x0) dirty.x0 = x - pad;
      if (y - pad < dirty.y0) dirty.y0 = y - pad;
      if (x + pad > dirty.x1) dirty.x1 = x + pad;
      if (y + pad > dirty.y1) dirty.y1 = y + pad;
    }
  };

  const flushDirty = () => {
    if (!dirty || !w || !h) return;
    const b = pixelBox(dirty);
    dirty = null;
    composeArea(b);
  };

  // One live redraw (or one eraser blit) per animation frame, even on a 240 Hz
  // stylus.
  let paintQueued = false;
  const schedulePaint = () => {
    if (paintQueued) return;
    paintQueued = true;
    requestAnimationFrame(() => {
      paintQueued = false;
      if (current && !current.e) drawLive();
      else flushDirty();
    });
  };

  const eraseDot = (p, width) => {
    ictx.save();
    ictx.globalCompositeOperation = 'destination-out';
    ictx.fillStyle = '#000';
    ictx.beginPath();
    ictx.arc(p.x, p.y, Math.max(0.6, width / 2), 0, Math.PI * 2);
    ictx.fill();
    ictx.restore();
  };

  const eraseLine = (a, b, width) => {
    ictx.save();
    ictx.globalCompositeOperation = 'destination-out';
    ictx.strokeStyle = '#000';
    ictx.lineWidth = Math.max(0.6, width);
    ictx.lineCap = 'round';
    ictx.lineJoin = 'round';
    ictx.beginPath();
    ictx.moveTo(a.x, a.y);
    ictx.lineTo(b.x, b.y);
    ictx.stroke();
    ictx.restore();
  };

  // The ink layer is reconciled from the stroke list. Pen strokes paint on top
  // of what is already there; eraser strokes cut into *everything* below, which
  // is why the eraser is replayed as its own final pass instead of being
  // interleaved. Without this an undo (or a resize) brought erased ink back.
  const rebuildInk = () => {
    // Re-assigning width/height CLEARS the canvas and resets its whole context
    // state, so the transforms and composite operation must be restored after.
    const W = canvas.width, H = canvas.height;
    if (inkLayer.width !== W || inkLayer.height !== H) {
      inkLayer.width = W;
      inkLayer.height = H;
    }
    if (liveLayer.width !== W || liveLayer.height !== H) {
      liveLayer.width = W;
      liveLayer.height = H;
    }
    ictx.setTransform(1, 0, 0, 1, 0, 0);
    ictx.globalCompositeOperation = 'source-over';
    ictx.globalAlpha = 1;
    ictx.clearRect(0, 0, inkLayer.width, inkLayer.height);
    ictx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, liveLayer.width, liveLayer.height);
    livePrev = null;
    strokes.filter(s => !s.e).forEach(paint);
    strokes.filter(s => s.e).forEach(paint);
    if (current) {
      if (current.e) paint(current);
      else {
        lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStroke(lctx, current);
        livePrev = strokeBox(current);
      }
    }
  };

  const repaint = () => { paintPaper(); rebuildInk(); compose(); };

  const newStroke = (pt) => ({
    c: color,
    w: erasing ? eraserWidth() : penWidth(),
    e: erasing,
    st: erasing ? 'solid' : pattern(),
    sr: erasing ? false : straighten,
    p: [pt],
    // per-point force (kept with the stroke so a replay keeps its data)
    pv: [pt.v == null ? 0.75 : pt.v]
  });

  const addStroke = (s) => {
    strokes.push(s);
    ops.push({ type: 'add' });
    if (ops.length > MAX_UNDO) ops.shift();
    syncTools();
  };


  /* ---------- resize / paper size ---------- */
  const fit = () => {
    if (!open) return;
    const nextW = canvas.clientWidth, nextH = canvas.clientHeight;
    if (!nextW || !nextH) return;
    const nextDpr = Math.min(window.devicePixelRatio || 1, 3);
    if (nextW === w && nextH === h && nextDpr === dpr) return;
    w = nextW; h = nextH; dpr = nextDpr;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    rectCache = null;
    repaint();
  };

  // Measure the title bar and the tool rows at their natural height. offsetHeight
  // would be distorted by the stretched canvas inside the panel.
  const chromeHeight = () => {
    let total = 0;
    for (const el of [head, bar]) {
      if (!el) continue;
      const r = el.getBoundingClientRect().height;
      const cs = getComputedStyle(el);
      total += r + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
    }
    return total;
  };

  // NOTE: this only ever *reads* geometry. The stage element it measures has
  // flex-shrink:0, so writing a too-large height here would stretch the panel
  // (and every later measurement) instead of being clamped.
  const measureMax = () => {
    const cs = getComputedStyle(panel);
    const rect = panel.getBoundingClientRect();
    let limit = parseFloat(cs.maxHeight);
    if (!limit || Number.isNaN(limit)) limit = window.innerHeight - 16;
    const padT = parseFloat(cs.paddingTop) || 0;
    const padB = parseFloat(cs.paddingBottom) || 0;
    const gap = parseFloat(cs.gap) || 0;
    // bottom border box → content top: padding, borders and the gaps between the
    // three rows (head, paper, tool rows)
    const chrome = rect.height - canvas.getBoundingClientRect().height;
    maxH = Math.max(160, Math.floor(limit - chrome));
    baseH = Math.round(maxH * REF);
  };

  const paperHeight = () => {
    const top = maxH || 1e4;
    return Math.max(120, Math.min(top, Math.round(top * SIZES[ladderIdx])));
  };

  const syncScale = () => {
    const pct = Math.round(SIZES[ladderIdx] / REF * 100);
    scaleVal.textContent = pct + '%';
    scaleVal.title = `Paper ${pct}% of the default size`;
    scaleIn.disabled = ladderIdx >= SIZES.length - 1;
    scaleOut.disabled = ladderIdx <= 0;
  };

  const applyScale = () => {
    if (!maxH) return;
    canvas.style.height = paperHeight() + 'px';
    rectCache = null;
    w = 0; h = 0;          // force fit() to rebuild both layers at the new size
    fit();
    syncScale();
  };

  const relayout = () => {
    if (!open) return;
    measureMax();
    applyScale();
  };

  const scheduleFit = () => {
    rectCache = null;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(fit);
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 260);
  };

  /* ---------- tools ---------- */
  const undoBtn = document.getElementById('pad-undo');
  const clearBtn = document.getElementById('pad-clear');
  const eraserBtn = document.getElementById('pad-eraser');
  const custom = document.getElementById('pad-custom');
  const customWrap = document.getElementById('pad-custom-wrap');
  const scaleIn = document.getElementById('pad-scale-in');
  const scaleOut = document.getElementById('pad-scale-out');
  const scaleVal = document.getElementById('pad-scale-val');
  const tip = document.getElementById('pad-tip');
  const swatches = [...panel.querySelectorAll('.pad-sw')];
  const styleBtns = [...panel.querySelectorAll('.pad-styles button')];
  const straightenBox = document.getElementById('pad-straighten');
  const bgBtns = [...panel.querySelectorAll('.pad-bg')];

  const syncTools = () => {
    undoBtn.disabled = !ops.length;
    clearBtn.disabled = !strokes.length && !current;
    eraserBtn.setAttribute('aria-pressed', String(erasing));
    canvas.classList.toggle('pad-erasing', erasing);
    styleBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.style === penStyle)));
    if (straightenBox) straightenBox.checked = straighten;
    syncScale();
  };

  const selectColor = (c, fromSwatch) => {
    color = c;
    erasing = false;
    swatches.forEach(b => b.setAttribute('aria-pressed', String(fromSwatch && b.dataset.color === c)));
    customWrap.dataset.on = String(!fromSwatch);
    custom.value = c;
    syncTools();
    savePrefs();
  };

  const selectStyle = (key) => {
    if (!STYLES[key]) return;
    penStyle = key;
    if (STYLES[key].size) size = STYLES[key].size;
    erasing = false;               // picking a nib puts the pen back in your hand
    syncTools();
    savePrefs();
  };

  const setStraighten = (on) => {
    straighten = !!on;
    syncTools();
    savePrefs();
  };

  const selectPaper = (p) => {
    paper = p;
    bgBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bg === p)));
    paintPaper();
    compose();
    savePrefs();
  };

  swatches.forEach(btn => {
    btn.addEventListener('click', () => selectColor(btn.dataset.color, true));
  });
  custom.addEventListener('input', () => selectColor(custom.value, false));

  styleBtns.forEach(btn => {
    btn.addEventListener('click', () => selectStyle(btn.dataset.style));
  });
  if (straightenBox) straightenBox.addEventListener('change', () => setStraighten(straightenBox.checked));

  bgBtns.forEach(btn => {
    btn.addEventListener('click', () => selectPaper(btn.dataset.bg));
  });

  const stepScale = (dir) => {
    const next = Math.min(SIZES.length - 1, Math.max(0, ladderIdx + dir));
    if (next === ladderIdx) return;
    ladderIdx = next;
    applyScale();
    savePrefs();
  };
  scaleIn.addEventListener('click', () => stepScale(1));
  scaleOut.addEventListener('click', () => stepScale(-1));

  eraserBtn.addEventListener('click', () => {
    erasing = !erasing;
    syncTools();
  });

  undoBtn.addEventListener('click', () => {
    const op = ops.pop();
    if (!op) return;
    if (op.type === 'add') strokes.pop();
    else if (op.type === 'clear') strokes = op.strokes;
    rebuildInk();
    compose();
    syncTools();
  });

  clearBtn.addEventListener('click', () => {
    if (!strokes.length && !current) return;
    ops.push({ type: 'clear', strokes });
    if (ops.length > MAX_UNDO) ops.shift();
    strokes = [];
    current = null;
    rebuildInk();
    compose();
    syncTools();
  });

  /* ---------- hint toast ---------- */
  const showTip = (text, ms = 2600) => {
    if (!tip) return;
    tip.textContent = text;
    tip.classList.add('show');
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => tip.classList.remove('show'), ms);
  };

  /* ---------- pointer input ---------- */
  const position = (e) => {
    const r = rectCache || (rectCache = canvas.getBoundingClientRect());
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const isMouse = (e) => e.pointerType === 'mouse';

  /* Force of the nib, 0..1. A stylus reports real pressure; a finger or mouse
     gets the same feel simulated from speed, so a quick flick still thins. */
  const forceOf = (ev, dist) => {
    if (ev.pressure != null && ev.pressure > 0 && ev.pointerType === 'pen') {
      return clamp(0.15 + 0.85 * Math.min(1, ev.pressure), 0, 1);
    }
    const dt = Math.max(1, ev.timeStamp - (current && current.t ? current.t : ev.timeStamp - 16));
    const speed = (dist || 0) / dt;   // px per ms
    if (current) current.t = ev.timeStamp;
    return clamp(0.35 + 0.65 * clamp(1.05 - speed * 1.6, 0.25, 1), 0, 1);
  };

  const abandonStroke = () => {
    if (current) {
      current = null;
      rebuildInk();
      compose();
      syncTools();
    }
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (isMouse(e) && e.button !== 0) return;
    e.preventDefault();
    if (!w || !h) fit();
    rectCache = null;
    if (drawingId !== null) return;   // one pointer draws; extra fingers are ignored
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    drawingId = e.pointerId;
    const start = position(e);
    start.v = forceOf(e, 0);
    current = newStroke(start);
    livePrev = null;
    if (current.e) {
      eraseDot(start, current.w);
      growDirty(start.x, start.y, current.w);
      flushDirty();
    } else {
      drawLive();
    }
    syncTools();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drawingId || !current) return;
    const evts = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const list = evts && evts.length ? evts : [e];
    let added = 0;
    const minGap = Math.max(0.5, size * 0.22);
    for (const ev of list) {
      const p = position(ev);
      const last = current.p[current.p.length - 1];
      const dist = Math.hypot(p.x - last.x, p.y - last.y);
      if (dist < minGap) continue;
      const pressure = current.e ? 0.75 : forceOf(ev, dist);
      current.p.push({ x: p.x, y: p.y });
      current.pv.push(pressure);
      if (current.e) {
        eraseLine(last, p, current.w);
        growDirty(last.x, last.y, current.w);
        growDirty(p.x, p.y, current.w);
      }
      added++;
    }
    if (!added) return;
    schedulePaint();
  });

  const finish = (e) => {
    if (e.pointerId !== drawingId) return;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    drawingId = null;
    if (current) {
      if (current.e) {
        flushDirty();
      } else {
        // commit the finished stroke to the ink layer; the live copy goes away
        drawStroke(ictx, current);
        clearLive();
      }
      addStroke(current);
      current = null;
    }
    compose();
    syncTools();
  };

  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('pointerleave', (e) => { if (isMouse(e)) rectCache = null; });
  // A stylus or finger resting on the paper must not scroll or zoom the page.
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ---------- open / close ---------- */
  let lastFocus = null;

  const setOpen = (next) => {
    if (next === open) return;
    open = next;
    fab.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    if (open) {
      lastFocus = document.activeElement;
      // Dim the page behind the pad only where the pad is used like a sheet of
      // paper (touch-first screens); on desktop it stays a floating panel.
      if (backdrop && window.matchMedia('(pointer: coarse)').matches) backdrop.classList.add('show');
      relayout();
      requestAnimationFrame(() => {
        relayout();
        panel.focus({ preventScroll: true });
      });
      showTip('Tap + or − to resize the paper', 3000);
    } else {
      abandonStroke();
      drawingId = null;
      rectCache = null;
      if (backdrop) backdrop.classList.remove('show');
      syncTools();
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus({ preventScroll: true });
      else fab.focus({ preventScroll: true });
    }
  };

  fab.addEventListener('click', () => setOpen(!open));
  document.getElementById('pad-close').addEventListener('click', () => setOpen(false));
  if (backdrop) backdrop.addEventListener('pointerdown', () => setOpen(false));

  document.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  });

  window.addEventListener('resize', () => { scheduleFit(); relayout(); });
  window.addEventListener('orientationchange', () => { scheduleFit(); relayout(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) relayout(); });
  if (window.ResizeObserver) new ResizeObserver(scheduleFit).observe(stage);
  // repaint paper and ink when the theme (or its CSS variables) changes
  new MutationObserver(() => { if (open) repaint(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

  /* ---------- initial state ---------- */
  selectColor(color, swatches.some(b => b.dataset.color === color));
  syncTools();
  bgBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bg === paper)));
  syncTools();
})();
