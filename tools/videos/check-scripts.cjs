#!/usr/bin/env node
// Check video scripts (D-227): node tools/videos/check-scripts.cjs [content/videos/<sport>/<slug>.json ...]
// With no arguments, checks every script under content/videos/. Each one must
// name a story that exists, fit the shape rules, and use only numbers in that
// story's .facts.json. A script whose story was unpublished is reported and
// skipped, not failed: the story is gone, so nothing would render from it.
const fs = require('node:fs');
const path = require('node:path');
const videoPlan = require('./video-plan.cjs');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'content', 'videos');

function allScripts(root = ROOT) {
    const dir = path.join(root, 'content', 'videos');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).flatMap(sport => {
        const d = path.join(dir, sport);
        if (!fs.statSync(d).isDirectory()) return [];
        return fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => path.join(d, f));
    });
}

// { file, status: 'ok' | 'orphan' | 'bad', problems }
function checkFile(file, root = ROOT) {
    const sport = path.basename(path.dirname(file));
    const slug = path.basename(file, '.json');
    let script;
    try { script = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { file, status: 'bad', problems: [`not JSON: ${e.message}`] }; }
    if (script.story !== `${sport}/${slug}`) return { file, status: 'bad', problems: [`"story" must be "${sport}/${slug}" to match the file name`] };
    const storyFile = path.join(root, 'content', sport, 'stories', `${slug}.md`);
    if (!fs.existsSync(storyFile)) return { file, status: 'orphan', problems: [`no story ${sport}/${slug}`] };
    try {
        const f = videoPlan.storyFiles(sport, slug, root);
        const problems = videoPlan.checkScript(script, f.storyText, f.factsDoc, sport);
        if (problems.length) return { file, status: 'bad', problems };
        videoPlan.buildPlan({ sport, slug, storyText: f.storyText, factsDoc: f.factsDoc, script, root });
        return { file, status: 'ok', problems: [] };
    } catch (e) {
        return { file, status: 'bad', problems: [e.message] };
    }
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const files = args.length ? args.map(a => path.resolve(a)) : allScripts();
    let bad = 0;
    for (const file of files) {
        const r = checkFile(file);
        const rel = path.relative(ROOT, file);
        if (r.status === 'ok') console.log(`ok      ${rel}`);
        else if (r.status === 'orphan') console.log(`skip    ${rel}: ${r.problems[0]}`);
        else { bad++; console.log(`FAIL    ${rel}`); r.problems.forEach(p => console.log(`        ${p}`)); }
    }
    if (!files.length) console.log(`no scripts under ${path.relative(ROOT, DIR)}`);
    if (bad) process.exitCode = 2;
}

module.exports = { allScripts, checkFile };
