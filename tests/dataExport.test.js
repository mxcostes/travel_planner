const test = require('node:test');
const assert = require('node:assert/strict');
const { csvCell, csv, safeName, uniquePaths } = require('../controllers/dataExport');

test('commas, quotes and new lines stay in their cell', () => {
    assert.equal(csvCell('Lisbon, Portugal'), '"Lisbon, Portugal"');
    assert.equal(csvCell('the "old" town\nby foot'), '"the ""old"" town\nby foot"');
    assert.equal(csvCell(null), '');
    assert.equal(csv({ A: (r) => r.a, B: () => 0 }, [{ a: 'x' }]), '\uFEFFA,B\r\nx,0\r\n');
});

test('nothing runs as a formula, but numbers and phone numbers stay as they are', () => {
    assert.equal(csvCell('=1+1'), "'=1+1");
    assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell('+351 210 000 000'), '+351 210 000 000');
    assert.equal(csvCell('-12.50'), '-12.50');
});

test('names are safe as files, and can never leave their folder', () => {
    assert.equal(safeName('../../etc/passwd', 'x'), 'etc passwd');
    assert.equal(safeName('Rome: a/b?.pdf', 'x'), 'Rome a b.pdf');
    assert.equal(safeName('..', 'Trip'), 'Trip');
    assert.equal(safeName('', 'Trip'), 'Trip');
    assert.equal(safeName('con.pdf', 'x'), 'con_.pdf');
    assert.equal(safeName(`${'a'.repeat(200)}.pdf`, 'x'), `${'a'.repeat(80)}.pdf`);
    assert.equal(safeName('São Jorge 🏰', 'x'), 'São Jorge 🏰');
});

test('two files with the same name are both kept', () => {
    const unique = uniquePaths();
    assert.deepEqual(['a/T.pdf', 'a/t.pdf', 'a/T.pdf', 'b/T.pdf'].map(unique), ['a/T.pdf', 'a/t (2).pdf', 'a/T (3).pdf', 'b/T.pdf']);
});
