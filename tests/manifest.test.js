// The install manifest paints the iOS/Android splash screen and the
// installed app's title bar. It kept the pre-Ink + Ice navy (#060c18) and an
// "MLB analytics dashboard" description for weeks after D-212, because
// nothing tied it to the tokens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const vars = fs.readFileSync(path.join(root, 'css', 'variables.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const bgBase = vars.match(/:root\s*\{[^}]*?--bg-base:\s*(#[0-9a-f]{6})/i)[1].toLowerCase();

test('manifest colors are the dark theme base, as index.html theme-color is', () => {
    assert.equal(manifest.background_color.toLowerCase(), bgBase);
    assert.equal(manifest.theme_color.toLowerCase(), bgBase);
    assert.equal(html.match(/name="theme-color" content="(#[0-9a-f]{6})"/i)[1].toLowerCase(), bgBase);
});

test('manifest describes every live sport, not MLB alone', () => {
    for (const sport of ['MLB', 'NFL', 'NBA', 'WNBA']) assert.match(manifest.description, new RegExp(`\\b${sport}\\b`));
    assert.doesNotMatch(manifest.description, /MLB analytics dashboard/);
});

test('manifest shortcuts open real routes', () => {
    const nav = fs.readFileSync(path.join(root, 'js', 'navigation.js'), 'utf8');
    assert.ok(manifest.shortcuts.length >= 3);
    for (const s of manifest.shortcuts) {
        const hash = s.url.split('#')[1];
        if (hash) assert.match(nav, new RegExp(`'${hash}'`), `${s.url} is not a view navigation.js knows`);
        else assert.ok(s.url === '/' || fs.existsSync(path.join(root, 'functions', s.url, 'index.js')), `${s.url} has no page`);
    }
});
