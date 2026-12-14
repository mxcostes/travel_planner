const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { computeAssetVersion } = require('../config/assetVersion');

test('asset version is stable and changes when a file changes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assets-'));
    fs.writeFileSync(path.join(dir, 'a.css'), 'body { color: red; }');
    const first = computeAssetVersion([dir]);
    assert.match(first, /^[0-9a-f]{10}$/);
    assert.equal(computeAssetVersion([dir]), first);

    fs.writeFileSync(path.join(dir, 'a.css'), 'body { color: blue; }');
    assert.notEqual(computeAssetVersion([dir]), first);
    fs.rmSync(dir, { recursive: true });
});

test('the real public/css and public/js produce a version', () => {
    assert.match(computeAssetVersion(), /^[0-9a-f]{10}$/);
});
