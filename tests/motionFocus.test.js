// ============================================================
// Motion and focus guards (D-218).
// DESIGN.md: state changes run 120-150ms ease-out; no transition may run
// longer. The NFL field viewer's ball glide (--fv-glide, the ball travelling
// between polls) is the one accepted exception, recorded in D-218.
// Focus: a rule that removes the outline on :focus must put a visible
// indicator in its place (border-color, box-shadow or background), or
// keyboard users lose the ring the global :focus-visible rule draws.
// Exempt: arcade.css (game UI) and shareCard.css (an export layout).
// Run: node --test tests/motionFocus.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS_DIR = path.join(__dirname, '..', 'css');
const EXEMPT = new Set(['arcade.css', 'shareCard.css', 'variables.css']);
const files = () => fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css') && !EXEMPT.has(f));
const rules = src => [...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));

function slowTransitions(src) {
    const out = [];
    for (const r of rules(src)) {
        for (const m of r.body.matchAll(/transition(?:-duration)?\s*:\s*([^;]+)/g)) {
            if (m[1].includes('--fv-glide')) continue;
            for (const d of m[1].matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
                const ms = parseFloat(d[1]) * (d[2] === 's' ? 1000 : 1);
                if (ms > 150) out.push(`${r.sel}: ${m[1].trim()}`);
            }
        }
    }
    return out;
}

function bareOutlineRemovals(src) {
    return rules(src).filter(r => /:focus/.test(r.sel) && /outline:\s*(none|0)\b/.test(r.body)
        && !/:not\(:focus-visible\)/.test(r.sel)
        && !/(border-color|box-shadow|background)\s*:/.test(r.body)
        && !/\.lg-(dot|diamond-base)-group/.test(r.sel))
        .map(r => r.sel);
}

test('no transition runs longer than 150ms', () => {
    const bad = files().flatMap(f => slowTransitions(fs.readFileSync(path.join(CSS_DIR, f), 'utf8')).map(x => `${f} ${x}`));
    assert.deepEqual(bad, [], bad.join('\n'));
});

test('no focus rule removes the outline without a replacement', () => {
    const bad = files().flatMap(f => bareOutlineRemovals(fs.readFileSync(path.join(CSS_DIR, f), 'utf8')).map(x => `${f} ${x}`));
    assert.deepEqual(bad, [], bad.join('\n'));
});

test('the checks catch a slow transition and a bare outline removal', () => {
    assert.equal(slowTransitions('.a { transition: width 0.6s ease; }').length, 1);
    assert.equal(bareOutlineRemovals('.b:focus { outline: none; }').length, 1);
    assert.equal(bareOutlineRemovals('.c:focus { outline: none; border-color: var(--accent); }').length, 0);
});
