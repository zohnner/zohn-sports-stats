// Three phone-width breakages measured at 390px on 2026-12-02: the hero's
// home team tile ran 18px past the banner, the MLB linescore cut off H and E
// (341px table in 298px), and the footer links were 14px tall.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const main = read('css/main.css'), comp = read('css/components.css'), html = read('index.html');

function block(css, query) {
    const out = [];
    const re = new RegExp(`@media \\(${query.replace(/[()]/g, '\\$&')}\\) \\{`, 'g');
    let m;
    while ((m = re.exec(css))) {
        let depth = 1, i = re.lastIndex;
        while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
        out.push(css.slice(re.lastIndex, i - 1));
    }
    return out.join('\n');
}

test('the hero team tiles stack on narrow phones', () => {
    const b = block(main, 'max-width: 440px');
    assert.match(b, /\.hero-board\s*\{\s*flex-direction:\s*column/);
    assert.match(b, /\.hero-board \.hero-row\s*\{\s*flex:\s*none/);
    assert.ok(main.indexOf('max-width: 440px') > main.indexOf('.hero-board { flex-direction: row; }'), 'the 440px rule must come after the 560px side-by-side rule');
});

test('the linescore cells tighten on phones so 9 innings and R/H/E fit', () => {
    assert.match(block(comp, 'max-width: 560px'), /\.gk-ls th, \.gk-ls td\s*\{\s*padding:\s*var\(--space-2\) var\(--space-1\)/);
});

test('footer links are 44px tap targets on phones', () => {
    const b = block(main, 'max-width: 768px');
    assert.match(b, /\.site-footer a\s*\{\s*padding-block:\s*15px/);
    assert.match(b, /\.site-footer-links a\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/);
    assert.match(html, /<span class="site-footer-links"><a href="\/about">/);
});
