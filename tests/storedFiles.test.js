const test = require('node:test');
const assert = require('node:assert/strict');
const { removeUnusedFiles } = require('../controllers/storedFiles');

function stores({ used = [], failing = [] } = {}) {
    const removed = [];
    return {
        removed,
        db: { query: async (sql, [file]) => [[{ used: used.includes(file) ? 1 : 0 }]] },
        s3: { send: async ({ input }) => {
            if (failing.includes(input.Key)) throw new Error('Access Denied');
            removed.push(input.Key);
        } }
    };
}

test('removes each unused file once and skips blanks', async () => {
    const s = stores();
    await removeUnusedFiles(s, ['a.pdf', null, undefined, 'a.pdf', 'b.jpg']);
    assert.deepEqual(s.removed, ['a.pdf', 'b.jpg']);
});

test('keeps a file something else still uses', async () => {
    const s = stores({ used: ['a.pdf'] });
    await removeUnusedFiles(s, ['a.pdf', 'b.jpg']);
    assert.deepEqual(s.removed, ['b.jpg']);
});

test("a file that can't be removed doesn't stop the others or throw", async (t) => {
    t.mock.method(console, 'error', () => {});
    const s = stores({ failing: ['a.pdf'] });
    await removeUnusedFiles(s, ['a.pdf', 'b.jpg']);
    assert.deepEqual(s.removed, ['b.jpg']);
});

test('keeps the file when the database cannot say whether it is used', async (t) => {
    t.mock.method(console, 'error', () => {});
    const s = stores();
    s.db.query = async () => { throw new Error('gone'); };
    await removeUnusedFiles(s, ['a.pdf']);
    assert.deepEqual(s.removed, []);
});
