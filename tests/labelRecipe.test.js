// ============================================================
// One label recipe (D-217). Every uppercase label in the product CSS uses one
// of two tracking tokens: --tracking-eyebrow (the .eyebrow recipe, section
// kickers) or --tracking-label (column heads, chips, badges), at weight 700
// or lighter outside the eyebrow. Before D-217, 146 uppercase rules carried
// ~40 hand-tuned size/weight/tracking combinations.
// Exempt: arcade.css (game UI) and shareCard.css (a fixed PNG layout).
// Run: node --test tests/labelRecipe.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS_DIR = path.join(__dirname, '..', 'css');
const EXEMPT = new Set(['arcade.css', 'shareCard.css', 'variables.css']);

function uppercaseRules(src) {
    const css = src.replace(/\/\*[\s\S]*?\*\//g, '');
    const out = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(css))) {
        if (/text-transform:\s*uppercase/.test(m[2])) out.push({ sel: m[1].trim(), body: m[2] });
    }
    return out;
}

function violations(rules) {
    const bad = [];
    for (const r of rules) {
        const eyebrow = /(^|,)\s*\.eyebrow\b/.test(r.sel);
        const ls = (r.body.match(/letter-spacing:\s*([^;]+)/) || [])[1];
        const wt = (r.body.match(/font-weight:\s*(\d+)/) || [])[1];
        const okLs = ls && /var\(--tracking-(label|eyebrow)\)/.test(ls);
        if (!okLs) bad.push(`${r.sel}: letter-spacing ${ls || '(none)'}`);
        if (!eyebrow && wt && Number(wt) > 700) bad.push(`${r.sel}: font-weight ${wt}`);
    }
    return bad;
}

test('every uppercase label uses a tracking token and label weight', () => {
    const bad = [];
    for (const f of fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css') && !EXEMPT.has(f))) {
        for (const v of violations(uppercaseRules(fs.readFileSync(path.join(CSS_DIR, f), 'utf8')))) bad.push(`${f} ${v}`);
    }
    assert.deepEqual(bad, [], `uppercase labels off the recipe:\n${bad.join('\n')}`);
});

test('the checker catches a hand-tuned label', () => {
    const planted = '.x-label { font-size: var(--text-2xs); font-weight: 900; text-transform: uppercase; letter-spacing: 0.5px; }';
    assert.equal(violations(uppercaseRules(planted)).length, 2);
});
