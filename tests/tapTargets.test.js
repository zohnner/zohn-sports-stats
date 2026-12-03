// Phone header controls reach 44px touch targets (Apple HIG) through an
// invisible ::before hit area, so the header looks the same. Visible sizes
// measured 2026-12-02 at 390px: switcher 27px tall, sign-in 32px, search
// 36px, menu and brand 40px. Each must grow by at least the difference.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'main.css'), 'utf8');
const SPACE = { 'var(--space-1)': 4, 'var(--space-2)': 8 };

function phoneBlocks() {
    const out = [];
    const re = /@media \(max-width: 800px\) \{/g;
    let m;
    while ((m = re.exec(css))) {
        let depth = 1, i = re.lastIndex;
        while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
        out.push(css.slice(re.lastIndex, i - 1));
    }
    return out.join('\n');
}

// Grows per side, in px, from an inset like "calc(-1 * var(--space-2) - 1px) 0".
function growth(inset) {
    const px = v => {
        const c = v.match(/calc\(-1 \* (var\(--space-\d\))(?: - (\d+)px)?\)/);
        return c ? SPACE[c[1]] + Number(c[2] || 0) : (v === '0' ? 0 : NaN);
    };
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of inset.trim()) {
        if (ch === ' ' && !depth) { if (cur) parts.push(cur); cur = ''; continue; }
        if (ch === '(') depth++; else if (ch === ')') depth--;
        cur += ch;
    }
    if (cur) parts.push(cur);
    const [v, h = v] = parts;
    return { v: px(v), h: px(h) };
}

const SIZES = { '.sport-switch-trigger': [79, 27], '.auth-control': [69, 32], '.search-global-btn': [36, 36], '.menu-btn': [40, 40], '.brand': [40, 40] };

test('phone header controls have hit areas of at least 44px', () => {
    const block = phoneBlocks();
    for (const [sel, [w, h]] of Object.entries(SIZES)) {
        const rule = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(r => r[1].split(',').map(s => s.trim()).includes(`${sel}::before`));
        assert.ok(rule, `${sel} has no ::before hit area in the phone header`);
        assert.match(rule[2], /content:\s*''/);
        assert.match(rule[2], /position:\s*absolute/);
        const g = growth(rule[2].match(/inset:\s*([^;]+);/)[1]);
        assert.ok(h + 2 * g.v >= 44, `${sel} hit area is ${h + 2 * g.v}px tall`);
        assert.ok(w + 2 * g.h >= 44, `${sel} hit area is ${w + 2 * g.h}px wide`);
        assert.match(block, new RegExp(`[,\\s]${sel.replace('.', '\\.')}[,\\s][^{]*\\{\\s*position:\\s*relative`), `${sel} is not positioned`);
    }
});
