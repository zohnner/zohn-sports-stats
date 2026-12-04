// Original stylized football player for the pregame matchup video (2026-12-03).
// Not any real player, mascot or uniform: a plain helmet with one stripe, a
// jersey with a chest band, no logos, no numbers, eyes glowing out of a
// shadowed face. Drawn in SVG, posed by joint angles, so every frame is a pure
// function of the pose (template.html computes the pose from t).
//
// Angles are in degrees, measured from hanging straight down, positive toward
// the way the player faces. The player faces +x; mirror the group to face -x.
// The feet are kept on the ground: set() lifts or drops the pelvis to plant
// whichever foot reaches lowest.
(function () {
  var NS = 'http://www.w3.org/2000/svg';
  var L = { thigh: 80, shin: 76, upper: 64, fore: 58, hip: 8, foot: 14 };
  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function shade(hex, t) {
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
    return '#' + c.map(function (v) { var x = t < 0 ? v * (1 + t) : v + (255 - v) * t; return Math.round(x).toString(16).padStart(2, '0'); }).join('');
  }
  // A limb segment: a capsule hanging down +y from the joint, length len.
  function capsule(parent, len, w0, w1, fill, stroke) {
    var d = 'M' + (-w0 / 2) + ' 0 L' + (-w1 / 2) + ' ' + len + ' A' + (w1 / 2) + ' ' + (w1 / 2) + ' 0 0 0 ' + (w1 / 2) + ' ' + len +
      ' L' + (w0 / 2) + ' 0 A' + (w0 / 2) + ' ' + (w0 / 2) + ' 0 0 0 ' + (-w0 / 2) + ' 0 Z';
    return el('path', { d: d, fill: fill, stroke: stroke, 'stroke-width': 3, 'stroke-linejoin': 'round' }, parent);
  }

  var POSES = {
    stand: { lean: 0, head: 0, armF: [10, 22], armB: [-8, 18], legF: [5, -2], legB: [-5, -2], brow: 0, shrug: 0 },
    stance: { lean: 70, head: -48, armF: [70, -4], armB: [10, 70], legF: [74, -118], legB: [26, -96], brow: -0.8, shrug: 0 },
    lunge: { lean: 34, head: -22, armF: [70, 20], armB: [-40, 50], legF: [38, -40], legB: [-34, -6], brow: -1, shrug: 0 },
    stare: { lean: -6, head: 6, armF: [-34, 96], armB: [-30, 92], legF: [14, -4], legB: [-12, -2], brow: -1, shrug: 0.3 },
    flex: { lean: -8, head: -14, armF: [196, -12], armB: [212, -16], legF: [14, -4], legB: [-12, -2], brow: -0.5, shrug: 0.5 },
    shrug: { lean: 4, head: 14, armF: [-6, 96], armB: [-10, 92], legF: [6, -2], legB: [-6, -2], brow: 1, shrug: 1 },
    pump: { lean: -2, head: -10, armF: [194, -8], armB: [-12, 30], legF: [10, -4], legB: [-8, -2], brow: -0.3, shrug: 0.2 },
    droop: { lean: 14, head: 26, armF: [2, 6], armB: [-2, 6], legF: [4, -2], legB: [-4, -2], brow: 0.8, shrug: -0.3 },
    pull: { lean: -26, head: -6, armF: [78, 4], armB: [70, 14], legF: [40, -6], legB: [-22, -30], brow: -0.9, shrug: 0 },
    strain: { lean: -14, head: 8, armF: [86, 2], armB: [80, 10], legF: [28, -4], legB: [-14, -24], brow: 0.6, shrug: 0.2 },
  };

  function lerp(a, b, t) {
    var o = {};
    for (var k in a) {
      if (Array.isArray(a[k])) o[k] = [a[k][0] + (b[k][0] - a[k][0]) * t, a[k][1] + (b[k][1] - a[k][1]) * t];
      else o[k] = a[k] + ((b[k] == null ? a[k] : b[k]) - a[k]) * t;
    }
    return o;
  }
  function add(a, d, w) {
    var o = {};
    for (var k in a) {
      if (Array.isArray(a[k])) o[k] = [a[k][0] + ((d[k] || [0, 0])[0]) * w, a[k][1] + ((d[k] || [0, 0])[1]) * w];
      else o[k] = a[k] + (d[k] || 0) * w;
    }
    return o;
  }
  // A running stride at phase p (radians).
  function run(p) {
    var s = Math.sin(p), c = Math.cos(p);
    return { lean: 16, head: -10, armF: [-40 * s, 70], armB: [40 * s, 70], legF: [36 * s + 4, -40 - 30 * Math.max(0, c)], legB: [-36 * s + 4, -40 - 30 * Math.max(0, -c)], brow: -0.5, shrug: 0 };
  }

  var uid = 0;
  function mix(a, b, t) {
    var pa = [1, 3, 5].map(function (i) { return parseInt(a.slice(i, i + 2), 16); }), pb = [1, 3, 5].map(function (i) { return parseInt(b.slice(i, i + 2), 16); });
    return '#' + pa.map(function (v, i) { return Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0'); }).join('');
  }
  // Limb outlines in the limb's own frame, hanging down +y; front is +x.
  function limbPath(len, w0, w1, front, back) {
    var a = w0 / 2, c = w1 / 2;
    return 'M' + (-a) + ' 0 C' + (-a - back) + ' ' + (len * 0.32) + ' ' + (-c - back * 0.4) + ' ' + (len * 0.72) + ' ' + (-c) + ' ' + len +
      ' L' + c + ' ' + len + ' C' + (c + front * 0.4) + ' ' + (len * 0.7) + ' ' + (a + front) + ' ' + (len * 0.3) + ' ' + a + ' 0 Z';
  }

  // kit: {primary, trim, pants, outline}. Poster style: dark bodies backlit
  // in the team color from the side the player faces, glossy helmet, eyes lit.
  function make(parent, kit) {
    var id = 'ch' + (++uid), ink = '#070b16', ol = kit.outline || ink;
    var base = mix('#0b1120', kit.primary, 0.22), deep = mix('#05080f', kit.primary, 0.1), rim = kit.primary;
    var root = el('g', {}, parent);
    var defs = el('defs', {}, root);
    var grad = function (name, from, to, at) {
      var g = el('linearGradient', { id: id + name, x1: 0, y1: 0, x2: 1, y2: 0 }, defs);
      el('stop', { offset: 0, 'stop-color': from }, g); el('stop', { offset: at, 'stop-color': from }, g); el('stop', { offset: 1, 'stop-color': to }, g);
      return 'url(#' + id + name + ')';
    };
    var litF = grad('f', base, rim, 0.5), litB = grad('b', deep, mix(deep, rim, 0.55), 0.6);
    var litPants = grad('p', mix('#1a2233', kit.primary, 0.08), mix('#c3cddc', rim, 0.35), 0.45);
    var shell = el('radialGradient', { id: id + 'h', cx: 0.72, cy: 0.3, r: 0.85 }, defs);
    el('stop', { offset: 0, 'stop-color': mix(rim, '#ffffff', 0.25) }, shell); el('stop', { offset: 0.45, 'stop-color': rim }, shell); el('stop', { offset: 1, 'stop-color': mix(rim, '#05080f', 0.7) }, shell);
    var glow = el('filter', { id: id + 'g', x: '-100%', y: '-100%', width: '300%', height: '300%' }, defs);
    el('feGaussianBlur', { stdDeviation: 3 }, glow);
    var body = el('g', {}, root);
    var shadow = el('ellipse', { cx: 0, cy: 0, rx: 74, ry: 11, fill: '#000', opacity: 0.5 }, root);
    root.insertBefore(shadow, body);
    var parts = {};
    var shape = function (parent, d, fill) { return el('path', { d: d, fill: fill, stroke: ol, 'stroke-width': 2.5, 'stroke-linejoin': 'round' }, parent); };
    function arm(name) {
      var lit = name === 'B' ? litB : litF;
      var s = el('g', {}, null), e = el('g', { transform: 'translate(0 ' + L.upper + ')' }, s);
      shape(s, limbPath(L.upper + 6, 40, 30, 10, 4), lit);
      shape(e, limbPath(L.fore, 31, 24, 6, 3), lit);
      el('circle', { cx: 0, cy: 0, r: 14, fill: name === 'B' ? deep : base }, e);
      var mitt = el('g', { transform: 'translate(0 ' + (L.fore + 2) + ')' }, e);
      shape(mitt, 'M-13 -4 Q-16 14 -4 20 Q10 22 14 10 L13 -4 Z', name === 'B' ? deep : mix(base, rim, 0.25));
      el('path', { d: 'M-17 -2 Q0 -12 17 -2 L15 22 Q0 16 -15 22 Z', fill: lit, stroke: ol, 'stroke-width': 2.5 }, s);
      parts['arm' + name] = { s: s, e: e };
      return s;
    }
    function leg(name) {
      var h = el('g', {}, null), k = el('g', { transform: 'translate(0 ' + L.thigh + ')' }, h);
      shape(h, limbPath(L.thigh + 6, 56, 40, 14, 6), name === 'B' ? litB : litPants);
      shape(k, limbPath(L.shin, 38, 26, 4, 14), name === 'B' ? litB : litF);
      el('circle', { cx: 0, cy: 2, r: 19, fill: name === 'B' ? deep : mix('#1a2233', kit.primary, 0.08) }, k);
      el('path', { d: 'M-15 26 L15 26', stroke: rim, 'stroke-width': 4, opacity: name === 'B' ? 0.35 : 0.8 }, k);
      shape(k, 'M-15 ' + (L.shin - 6) + ' Q4 ' + (L.shin - 10) + ' 30 ' + (L.shin - 2) + ' Q46 ' + (L.shin + 4) + ' 40 ' + (L.shin + 14) + ' L-14 ' + (L.shin + 14) + ' Q-20 ' + (L.shin + 4) + ' -15 ' + (L.shin - 6) + ' Z', ink);
      el('path', { d: 'M-8 ' + (L.shin + 2) + ' L34 ' + (L.shin + 6), stroke: rim, 'stroke-width': 3, opacity: 0.7 }, k);
      parts['leg' + name] = { h: h, k: k };
      return h;
    }
    var hipB = el('g', { transform: 'translate(-6 ' + L.hip + ')' }, body), armBRoot = el('g', {}, body);
    var torso = el('g', {}, body);
    var hipF = el('g', { transform: 'translate(6 ' + L.hip + ')' }, body);
    hipB.appendChild(leg('B'));
    hipF.appendChild(leg('F'));
    // Torso: narrow waist, wide pads. Pelvis at the origin, up is -y.
    shape(torso, 'M-32 16 Q0 22 32 16 L34 -6 L-34 -6 Z', litPants);
    shape(torso, 'M-30 -4 Q-40 -50 -52 -96 Q-62 -136 -20 -148 L22 -148 Q62 -138 54 -96 Q42 -50 32 -4 Q0 2 -30 -4 Z', litF);
    el('path', { d: 'M40 -90 Q34 -50 28 -10', fill: 'none', stroke: rim, 'stroke-width': 3, opacity: 0.55 }, torso);
    el('path', { d: 'M-34 -6 Q0 0 34 -6', fill: 'none', stroke: rim, 'stroke-width': 5, opacity: 0.9 }, torso);
    shape(torso, 'M-62 -112 Q-58 -150 -6 -154 Q52 -154 66 -118 Q70 -100 52 -98 Q4 -120 -46 -100 Q-66 -98 -62 -112 Z', litF);
    el('path', { d: 'M-44 -134 Q6 -152 56 -128', fill: 'none', stroke: rim, 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.85 }, torso);
    var shoulderB = el('g', {}, armBRoot), shoulderF = el('g', {}, null);
    shoulderB.appendChild(arm('B'));
    // Head: neck at (6,-142).
    var head = el('g', {}, torso);
    shape(head, 'M-10 -8 L24 -8 L22 14 L-8 14 Z', deep);
    el('path', { d: 'M-50 -46 Q-54 -112 8 -114 Q58 -114 66 -66 Q70 -40 56 -30 L58 -12 Q36 -2 10 -6 Q-24 -2 -40 -16 Q-52 -26 -50 -46 Z', fill: 'url(#' + id + 'h)', stroke: ol, 'stroke-width': 3 }, head);
    el('path', { d: 'M-44 -62 Q-38 -108 10 -110 L22 -109 Q-24 -104 -34 -60 Z', fill: kit.trim, opacity: 0.9 }, head);
    el('path', { d: 'M8 -102 Q40 -100 52 -78', fill: 'none', stroke: '#ffffff', 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.55 }, head);
    el('path', { d: 'M18 -74 Q44 -80 62 -64 L64 -26 Q40 -16 18 -24 Z', fill: '#02040a' }, head);
    var eyes = el('g', {}, head);
    var eyeN = el('ellipse', { cx: 50, cy: -54, rx: 7, ry: 6, fill: '#f2f6fc' }, eyes);
    var eyeF = el('ellipse', { cx: 33, cy: -54, rx: 5.5, ry: 5, fill: '#f2f6fc', opacity: 0.8 }, eyes);
    var eyeGlow = el('g', { filter: 'url(#' + id + 'g)', opacity: 0.9 }, head);
    el('ellipse', { cx: 50, cy: -54, rx: 9, ry: 7, fill: rim }, eyeGlow); el('ellipse', { cx: 33, cy: -54, rx: 7, ry: 6, fill: rim }, eyeGlow);
    head.appendChild(eyes);
    var browN = el('rect', { x: 41, y: -67, width: 17, height: 4, rx: 2, fill: '#f2f6fc' }, head);
    var browF = el('rect', { x: 25, y: -67, width: 13, height: 4, rx: 2, fill: '#f2f6fc', opacity: 0.8 }, head);
    el('path', { d: 'M66 -74 Q72 -48 66 -20 M22 -40 Q46 -32 70 -40 M22 -27 Q46 -19 70 -27 M8 -58 L22 -40', fill: 'none', stroke: '#dfe5ee', 'stroke-width': 5.5, 'stroke-linecap': 'round' }, head);
    el('circle', { cx: -4, cy: -50, r: 7, fill: deep, stroke: rim, 'stroke-width': 2, opacity: 0.9 }, head);
    torso.appendChild(shoulderF);
    shoulderF.appendChild(arm('F'));
    torso.appendChild(head);

    function set(p, x, scale) {
      var legY = function (a) { var h = a[0] * Math.PI / 180, k = (a[0] + a[1]) * Math.PI / 180; return L.hip + L.thigh * Math.cos(h) + L.shin * Math.cos(k) + L.foot; };
      var lift = Math.max(legY(p.legF), legY(p.legB));
      body.setAttribute('transform', 'translate(0 ' + (-lift - (p.hop || 0)) + ')');
      torso.setAttribute('transform', 'rotate(' + p.lean + ')');
      head.setAttribute('transform', 'translate(6 -142) rotate(' + p.head + ') translate(-6 0)');
      var sh = -112 - 10 * p.shrug;
      armBRoot.setAttribute('transform', 'rotate(' + p.lean + ') translate(-14 ' + sh + ')');
      shoulderF.setAttribute('transform', 'translate(10 ' + sh + ')');
      [['F', p.armF], ['B', p.armB]].forEach(function (a) {
        parts['arm' + a[0]].s.setAttribute('transform', 'rotate(' + (-a[1][0]) + ')');
        parts['arm' + a[0]].e.setAttribute('transform', 'translate(0 ' + L.upper + ') rotate(' + (-a[1][1]) + ')');
      });
      [['F', p.legF], ['B', p.legB]].forEach(function (a) {
        parts['leg' + a[0]].h.setAttribute('transform', 'rotate(' + (-a[1][0]) + ')');
        parts['leg' + a[0]].k.setAttribute('transform', 'translate(0 ' + L.thigh + ') rotate(' + (-a[1][1]) + ')');
      });
      var b = p.brow;
      browN.setAttribute('transform', 'translate(0 ' + (b * 5) + ') rotate(' + (b * -18 - (b < 0 ? 4 : 0)) + ' 49 -65)');
      browF.setAttribute('transform', 'translate(0 ' + (b * 5) + ') rotate(' + (b * 16) + ' 30 -64)');
      var sq = b < 0 ? 1 + b * 0.35 : 1 + b * 0.15;
      eyeN.setAttribute('ry', 6 * sq); eyeF.setAttribute('ry', 5 * sq);
      shadow.setAttribute('rx', 74 * (1 - Math.min(0.5, (p.hop || 0) / 120)));
      root.setAttribute('transform', 'translate(' + x + ' 0) scale(' + scale + ')');
    }
    return { root: root, set: set };
  }

  window.Character = { make: make, POSES: POSES, lerp: lerp, add: add, run: run, shade: shade };
})();
