const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const yml = () => fs.readFileSync('.github/workflows/integrity-audit.yml', 'utf8');
const job = (s, name) => {
    const start = s.indexOf(`\n  ${name}:\n`);
    const rest = s.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
    return (next < 0 ? rest : rest.slice(0, next + 1)).split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
};

test('planted fault: the audit job runs repo code with no write permission', () => {
    const audit = job(yml(), 'audit');
    assert.match(audit, /integrity-audit\.cjs/);
    assert.doesNotMatch(audit, /:\s*write/);
    assert.match(audit, /persist-credentials: false/);
});

test('planted fault: a failed audit opens a labelled audit-failure issue from a job that runs no repo code', () => {
    const report = job(yml(), 'report');
    assert.match(report, /issues: write/);
    assert.doesNotMatch(report, /actions\/checkout|\bnode /, 'the report job runs no repo code');
    assert.match(report, /labels\[\]=audit-failure/, 'the label is set when the issue is opened, so the responder trigger fires');
    assert.match(report, /labels=audit-failure&state=open/, 'one open issue at a time');
    assert.match(report, /state=closed/, 'closed when the audit passes again');
});
