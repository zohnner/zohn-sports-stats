// Sound effects for a data video (D-241), synthesized from the plan's own
// timings: a whoosh on each beat change, rising ticks while a number counts,
// a low hit when it lands, a pluck per bar, and for a win-probability line a
// riser into each swing and a chord on the final; for a board a pluck per row,
// a riffle while the rows swap and a thud on the cut line; for a pregame matchup a
// run-in, a helmet clack at the clash, a flip per form chip, a pluck per tape row. Made from sine waves and seeded
// noise, so there is nothing to license and the same plan always sounds the
// same. Kept quiet: the owner can still lay a TikTok sound over it.
const RATE = 44100;

// [{t, kind, p}] for a plan. p is 0..1 where a kind takes a pitch.
function soundEvents(plan) {
    const ev = [];
    const add = (t, kind, p = 0) => { if (t >= 0 && t < plan.durationSec) ev.push({ t: +t.toFixed(3), kind, p }); };
    const countUp = (from, to) => { const n = 14; for (let i = 0; i < n; i++) add(from + (to - from) * Math.pow(i / n, 1.6), 'tick', i / n); };
    plan.beats.forEach((b, k) => {
        const s = b.start;
        if (k > 0) add(s, 'whoosh');
        if (b.type === 'hook' && plan.teaser) {
            if (plan.teaser.display.count != null) { countUp(s + 0.35, s + 1.45); add(s + 1.45, 'hit'); }
            else add(s + 0.4, 'hit');
        }
        if (b.type === 'stat') {
            if (b.display.count != null) { countUp(s + 0.25, s + 1.35); add(s + 1.35, 'hit'); }
            else add(s + 0.25, 'hit');
        }
        if (b.type === 'rank') add(s + 1.4, 'hit');
        if (b.type === 'bars') b.rows.forEach((r, i) => add(s + 0.4 + i * 0.22, r.hi ? 'hit' : 'pluck', i / Math.max(1, b.rows.length - 1)));
        if (b.type === 'winprob' && b.chart) {
            const tl = b.chart.timeline;
            tl.arrive.forEach((at, i) => {
                add(s + at - 0.5 - 0.55, 'riser', i / Math.max(1, tl.arrive.length - 1));
                countUp(s + at - 0.5, s + at + 0.2);
                add(s + at, 'hit');
            });
            add(s + tl.finalAt, 'hit');
            add(s + tl.finalAt, 'chord');
        }
        if (b.type === 'matchup' && b.sections) {
            // Timings follow template.html's MU choreography and panel cues.
            for (let i = 0; i < 6; i++) add(s + 0.08 + i * 0.15, 'step', i / 5);
            add(s + 1.25, 'hit');
            add(s + 1.6, 'riser', 0.4);
            add(s + 1.85, 'clack');
            add(s + 1.85, 'hit');
            for (const sec of b.sections) {
                const at = s + sec.l0;
                if (sec.kind === 'form') ['away', 'home'].forEach((ha, r) => b.form[ha].split('').forEach((g, i) => add(at + 0.3 + i * 0.36 + r * 0.04, 'tick', g === 'W' ? 0.9 : 0.15)));
                if (sec.kind === 'tape') b.rows.forEach((_, k) => add(at + sec.rowIn + k * sec.row, 'pluck', k / Math.max(1, b.rows.length - 1)));
                if (sec.kind === 'pred') { add(at + 0.1, 'whoosh'); countUp(at + 0.4, at + 1.7); add(at + 1.7, 'hit'); }
            }
        }
        if (b.type === 'board' && b.timing) {
            // Timings follow template.html's boardAnim: a pluck as each row lands,
            // a rattle while the rows swap, a tick per seed, a thud as the cut line draws.
            const T = b.timing;
            b.rows.forEach((r, i) => add(s + 0.3 + i * 0.1 + 0.2, 'pluck', i / Math.max(1, b.rows.length - 1)));
            add(s + T.shuffleAt, 'shuffle');
            b.rows.forEach(r => add(s + T.seedAt + (r.seed - 1) * 0.04 + 0.15, 'tick', 1 - (r.seed - 1) / Math.max(1, b.rows.length - 1)));
            if (b.cut) { add(s + T.cutAt, 'thud'); add(s + T.cutAt + 0.25, 'hit'); }
        }
        if (b.type === 'trails' && b.timing) {
            // Timings follow template.html's trailsAnim: a pluck, rising, as each
            // streak lands on the beat grid; a hit and a chord when the longest lands.
            const T = b.timing, n = T.lands.length;
            T.lands.forEach((at, k) => { if (k < n - 1) add(s + at, 'pluck', k / Math.max(1, n - 2)); });
            add(s + T.drop, 'hit');
            add(s + T.drop, 'chord');
        }
        if (b.type === 'columns') b.points.forEach((pt, i) => add(s + 0.4 + i * 0.07, i === b.hi ? 'hit' : 'pluck', i / Math.max(1, b.points.length - 1)));
    });
    return ev.sort((a, b) => a.t - b.t);
}

function rng(seed) {
    let x = seed >>> 0 || 1;
    return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) / 4294967296) * 2 - 1; };
}

function paint(buf, e, noise) {
    const at = Math.round(e.t * RATE);
    const put = (i, v) => { if (at + i < buf.length) buf[at + i] += v; };
    if (e.kind === 'tick') {
        const f = 1300 + 1100 * e.p, n = Math.round(0.03 * RATE);
        for (let i = 0; i < n; i++) put(i, 0.16 * Math.sin(2 * Math.PI * f * i / RATE) * Math.exp(-i / (0.006 * RATE)));
    } else if (e.kind === 'pluck') {
        const f = 520 + 420 * e.p, n = Math.round(0.12 * RATE);
        for (let i = 0; i < n; i++) put(i, 0.2 * Math.sin(2 * Math.PI * f * i / RATE) * Math.exp(-i / (0.03 * RATE)));
    } else if (e.kind === 'hit') {
        const n = Math.round(0.35 * RATE);
        let ph = 0;
        for (let i = 0; i < n; i++) {
            const f = 48 + 70 * Math.exp(-i / (0.04 * RATE));
            ph += 2 * Math.PI * f / RATE;
            put(i, 0.55 * Math.sin(ph) * Math.exp(-i / (0.09 * RATE)) + 0.12 * noise() * Math.exp(-i / (0.004 * RATE)));
        }
    } else if (e.kind === 'riser') {
        // A quiet upward sweep into a swing: tension before the hit.
        const n = Math.round(0.55 * RATE);
        let ph = 0;
        for (let i = 0; i < n; i++) {
            const x = i / n, f = 220 + 520 * x * x + 120 * e.p;
            ph += 2 * Math.PI * f / RATE;
            put(i, 0.1 * x * x * Math.sin(ph) + 0.05 * x * x * noise());
        }
    } else if (e.kind === 'step') {
        // A footstep: a short low thump, getting louder as the player arrives.
        const n = Math.round(0.09 * RATE);
        for (let i = 0; i < n; i++) put(i, (0.12 + 0.18 * e.p) * Math.sin(2 * Math.PI * 70 * i / RATE) * Math.exp(-i / (0.02 * RATE)));
    } else if (e.kind === 'clack') {
        // Helmets meeting: a sharp noise crack over a hollow knock.
        const n = Math.round(0.25 * RATE);
        for (let i = 0; i < n; i++) put(i, 0.5 * noise() * Math.exp(-i / (0.006 * RATE)) + 0.3 * Math.sin(2 * Math.PI * 820 * i / RATE) * Math.exp(-i / (0.03 * RATE)));
    } else if (e.kind === 'chord') {
        // The final: an open fifth with a slow fade.
        const n = Math.round(1.6 * RATE);
        for (let i = 0; i < n; i++) {
            const env = Math.min(1, i / (0.02 * RATE)) * Math.exp(-i / (0.6 * RATE));
            put(i, 0.09 * env * (Math.sin(2 * Math.PI * 220 * i / RATE) + Math.sin(2 * Math.PI * 330 * i / RATE) + 0.5 * Math.sin(2 * Math.PI * 440 * i / RATE)));
        }
    } else if (e.kind === 'shuffle') {
        // Cards riffling: a run of short filtered clicks over the swap, densest mid-way.
        for (let k = 0; k < 18; k++) {
            const x = k / 17, off = Math.round((0.05 + 0.8 * x) * RATE), amp = 0.22 * Math.sin(Math.PI * (0.15 + 0.85 * x));
            let y = 0;
            for (let i = 0; i < Math.round(0.025 * RATE); i++) { y += 0.35 * (noise() - y); put(off + i, amp * y * Math.exp(-i / (0.005 * RATE))); }
        }
    } else if (e.kind === 'thud') {
        // The cut line landing: a low, short drum.
        const n = Math.round(0.28 * RATE);
        let ph = 0;
        for (let i = 0; i < n; i++) { const f = 60 + 40 * Math.exp(-i / (0.03 * RATE)); ph += 2 * Math.PI * f / RATE; put(i, 0.45 * Math.sin(ph) * Math.exp(-i / (0.07 * RATE))); }
    } else if (e.kind === 'whoosh') {
        // Noise through a one-pole low-pass whose cutoff sweeps up then down.
        const n = Math.round(0.32 * RATE);
        let y = 0;
        for (let i = 0; i < n; i++) {
            const x = i / n, env = Math.sin(Math.PI * x) ** 2;
            const a = 0.02 + 0.2 * Math.sin(Math.PI * Math.min(1, x * 1.3));
            y += a * (noise() - y);
            put(i, 0.5 * env * y);
        }
    }
}

// 16-bit mono PCM WAV of the plan's full length.
function soundWav(plan) {
    const buf = new Float32Array(Math.round(plan.durationSec * RATE));
    const noise = rng(1009);
    for (const e of soundEvents(plan)) paint(buf, e, noise);
    const out = Buffer.alloc(44 + buf.length * 2);
    out.write('RIFF', 0); out.writeUInt32LE(36 + buf.length * 2, 4); out.write('WAVE', 8);
    out.write('fmt ', 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
    out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
    out.write('data', 36); out.writeUInt32LE(buf.length * 2, 40);
    for (let i = 0; i < buf.length; i++) out.writeInt16LE(Math.round(Math.tanh(buf[i] * 1.2) * 0.8 * 32767), 44 + i * 2);
    return out;
}

module.exports = { soundEvents, soundWav, RATE };
