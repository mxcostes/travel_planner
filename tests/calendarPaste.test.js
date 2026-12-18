const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('../public/js/calendarPaste');

const h = (line) => cp.parseDayHeader(line);

test('parseDayHeader: the ways a calendar writes a day', () => {
    assert.deepEqual(
        (({ weekday, day, month }) => ({ weekday, day, month }))(h('Friday 23rd')),
        { weekday: 5, day: 23, month: undefined });
    assert.equal(h('Sat May 1').month, 5);
    assert.equal(h('Sat May 1').day, 1);
    assert.equal(h('Tues 27').weekday, 2);
    assert.equal(h('Thurs 29').weekday, 4);
    assert.equal(h('Sun 25').weekday, 0);
    assert.equal(h('25 April 2027').year, 2027);
    assert.equal(h('April 25, 2027').month, 4);
    assert.equal(h('Wednesday, 5th of May').month, 5);
    assert.equal(h('2027-04-25').day, 25);
    assert.equal(h('Day 3 - Kyoto').dayNumber, 3);
    assert.equal(h('Day 3 - Kyoto').rest, 'Kyoto');
    assert.equal(h('Sat 24th Tokyo').rest, 'Tokyo');
    assert.equal(h('Sat 24th').text, 'Sat 24th');
});

test('parseDayHeader: ordinary lines are not headings', () => {
    for (const line of ['Tokyo', '1pm from MTL', '3pm landing', '5pm - 5pm MTL', 'Dinner: okonomimura, 5 floor resturant',
        'May 5 tickets go on sale', 'Day trip to Nara', 'Sat 45', 'Mon 3pm', 'Preferred seat; 3359 for adults', '', null]) {
        assert.equal(h(line), null, String(line));
    }
});

test('resolveDates: months and years carried from the trip, rolling over at month end', () => {
    const heads = ['Friday 23rd', 'Sat 24th', 'Sun 25', 'Fri 30', 'Sat May 1', 'Sun 2', 'Sat 8'].map(h);
    const dates = cp.resolveDates(heads, { start: '2027-04-23', end: '2027-05-08' }).map(cp.ymdOf);
    assert.deepEqual(dates, ['2027-04-23', '2027-04-24', '2027-04-25', '2027-04-30', '2027-05-01', '2027-05-02', '2027-05-08']);
});

test('resolveDates: the weekday settles which month, even far from the trip start', () => {
    // Trip dates say April, but these headings are a week in June 2027.
    const dates = cp.resolveDates(['Mon 7', 'Tue 8'].map(h), { start: '2027-04-23', end: '2027-06-30' }).map(cp.ymdOf);
    assert.deepEqual(dates, ['2027-06-07', '2027-06-08']);
});

test('resolveDates: no trip dates - anchored on a heading with a year, else left as written', () => {
    const anchored = cp.resolveDates(['Fri 23 April 2027', 'Sat 24', 'Sun 25'].map(h), {}).map(cp.ymdOf);
    assert.deepEqual(anchored, ['2027-04-23', '2027-04-24', '2027-04-25']);
    assert.deepEqual(cp.resolveDates(['Sun 25', 'Mon 26'].map(h), {}), [null, null]);
});

test('resolveDates: Day N counts from the trip start', () => {
    assert.deepEqual(cp.resolveDates(['Day 1', 'Day 3'].map(h), { start: '2027-04-23' }).map(cp.ymdOf), ['2027-04-23', '2027-04-25']);
});

test('tidyLines: drops rules and blanks, joins "vs" choices, strips bullets', () => {
    assert.deepEqual(cp.tidyLines(['Tsutenkaku slide', '—-------', '', '• Kuroman market', 'Vs ', 'Shinsekai Market']),
        ['Tsutenkaku slide', 'Kuroman market vs Shinsekai Market']);
});

// The shape of a two-week calendar copied from Word: rows of day headings
// across, each column's cell below belonging to that day; the first week
// starts mid-row.
const calendar = [
    [[], [], [], [], [], ['Friday 23rd'], ['Sat 24th']],
    [[], [], [], [], [], ['1pm from MTL'], ['3pm landing', 'Tokyo', 'Ichiran Ramen for dinner']],
    [['Sun 25'], ['Mon 26'], ['Tues 27'], ['Wed 28'], ['Thurs 29'], ['Fri 30'], ['Sat May 1']],
    [['Tokyo', 'Shibuya Sky'], ['Tokyo'], ['Tokyo/Kyoto', 'Ryokan'], ['Kyoto'], ['Kyoto', 'Shrine early'], ['Osaka'], ['Osaka', 'Universal day!', '—------', 'Kuroman market', 'Vs', 'Shinsekai Market']],
    [['Sun 2'], ['Mon 3'], [], [], [], [], []],
    [['Hiroshima', 'Peace museum'], ['Okinawa', 'Flight 11:20am- 1:15pm'], [], [], [], [], []]
];

test('gridToDays + daysToText: a calendar grid comes out one dated block per day', () => {
    const out = cp.daysToText([cp.gridToDays(calendar)], ['Osaka shops:', 'BB garage'], { start: '2027-04-23', end: '2027-05-08' });
    assert.equal(out.dayCount, 11);
    assert.equal(out.first, '2027-04-23');
    assert.equal(out.last, '2027-05-03');
    assert.equal(out.undated, 0);
    const blocks = out.text.split('\n\n');
    assert.equal(blocks[0], 'Friday, April 23, 2027\n- 1pm from MTL');
    assert.equal(blocks[1], 'Saturday, April 24, 2027\n- 3pm landing\n- Tokyo\n- Ichiran Ramen for dinner');
    assert.equal(blocks[8], 'Saturday, May 1, 2027\n- Osaka\n- Universal day!\n- Kuroman market vs Shinsekai Market');
    assert.equal(blocks[10], 'Monday, May 3, 2027\n- Okinawa\n- Flight 11:20am- 1:15pm');
    assert.equal(blocks[11], 'Notes with no day (not in the calendar):\n- Osaka shops:\n- BB garage');
});

test('gridToDays: a list with one day per row, continuation rows included', () => {
    const sheet = [
        [['Date'], ['Place'], ['Plan']],
        [['Mon 26 April'], ['Tokyo'], ['teamLab', 'Sushi dinner']],
        [[], [], ['Karaoke']],
        [['Tue 27 April'], ['Kyoto'], ['Fushimi Inari']]
    ];
    const { days, extras } = cp.gridToDays(sheet);
    assert.deepEqual(extras, ['Date', 'Place', 'Plan']);
    assert.equal(days.length, 2);
    assert.deepEqual(days[0].lines, ['Tokyo', 'teamLab', 'Sushi dinner', 'Karaoke']);
    assert.deepEqual(days[1].lines, ['Kyoto', 'Fushimi Inari']);
});

test('daysToText: the same date twice is one block; fewer than 2 days is not a plan', () => {
    const grid = [[['Mon 26'], ['Tue 27']], [['A'], ['B']], [['Mon 26'], []], [['C'], []]];
    const out = cp.daysToText([cp.gridToDays(grid)], [], { start: '2027-04-26' });
    // Mon 26 again after Tue 27 reads as the next Monday the 26th (July), so
    // it stays its own day rather than piling onto April's.
    assert.equal(out.dayCount, 3);
    assert.equal(cp.daysToText([cp.gridToDays([[['Mon 26']], [['A']]])], [], {}), null);
});

test('daysToText: headings with no date anchor are kept as written, in reading order', () => {
    const out = cp.daysToText([cp.gridToDays([[['Sun 25'], ['Mon 26']], [['A'], ['B']]])], [], {});
    assert.equal(out.text, 'Sun 25\n- A\n\nMon 26\n- B');
    assert.equal(out.undated, 2);
});
