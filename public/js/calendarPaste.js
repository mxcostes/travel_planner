// Pasting a calendar table into the itinerary import box (itinerary_import.ejs).
//
// Copying a table out of Word, Google Docs or a spreadsheet puts two copies on
// the clipboard: plain text, where a calendar grid comes out flattened (a
// week's day headers first, then each day's contents, with no telling which
// goes where), and HTML, which still has every cell in its place. This reads
// the HTML: it ties each cell to the day heading above it (or beside it, for a
// date-per-row sheet), works out each day's full date from the trip's dates,
// and writes the plan back out as one block per day for Claude to read.
//
// The parsing below is plain functions so tests/calendarPaste.test.js can run
// them in Node; only tableToGrid and the paste hook at the bottom need a page.
(function (root) {
    var WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    var WD = '(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)\\.?';
    var MO = '(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\\.?';
    var DD = '(\\d{1,2})(?:st|nd|rd|th)?';
    var YY = '(?:,?\\s+(\\d{4}))?';
    // What may follow a heading on its line: nothing, or a separator and more
    // (e.g. "Day 3 - Kyoto"). After a weekday form plain space is enough too
    // ("Sat 24th Tokyo"); a bare "May 5 ..." needs a separator, so an ordinary
    // line that happens to start with a date isn't taken for a heading.
    var REST_SEP = '(?:\\s*$|\\s*[-–—:|,]\\s*(.*)$)';
    var REST_ANY = '(?:\\s*$|\\s*[-–—:|,]?\\s+(.*)$|\\s*[-–—:|,]\\s*(.*)$)';

    var PATTERNS = [
        { re: new RegExp('^' + WD + '[,\\s]+' + MO + '\\s+' + DD + YY + REST_ANY, 'i'), wd: 1, mo: 2, d: 3, y: 4, rest: [5, 6] },
        { re: new RegExp('^' + WD + '[,\\s]+' + DD + '\\s+(?:of\\s+)?' + MO + YY + REST_ANY, 'i'), wd: 1, d: 2, mo: 3, y: 4, rest: [5, 6] },
        { re: new RegExp('^' + WD + '[,\\s]+' + DD + REST_ANY, 'i'), wd: 1, d: 2, rest: [3, 4] },
        { re: new RegExp('^' + MO + '\\s+' + DD + YY + REST_SEP, 'i'), mo: 1, d: 2, y: 3, rest: [4] },
        { re: new RegExp('^' + DD + '\\s+(?:of\\s+)?' + MO + YY + REST_SEP, 'i'), d: 1, mo: 2, y: 3, rest: [4] },
        { re: new RegExp('^(\\d{4})-(\\d{2})-(\\d{2})' + REST_SEP, 'i'), y: 1, moNum: 2, d: 3, rest: [4] },
        { re: new RegExp('^day\\s+(\\d{1,3})' + REST_SEP, 'i'), dayNumber: 1, rest: [2] }
    ];

    var clean = function (text) {
        return String(text == null ? '' : text).replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
    };
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };

    // A day heading at the start of a line ("Friday 23rd", "Sat May 1",
    // "25 April 2027", "2027-04-25", "Day 3 - Kyoto"), or null.
    // { weekday (0-6), day, month (1-12), year, dayNumber, rest, text }
    function parseDayHeader(line) {
        var text = clean(line).replace(/[.!]+$/, '');
        if (!text) return null;
        for (var i = 0; i < PATTERNS.length; i++) {
            var p = PATTERNS[i];
            var m = p.re.exec(text);
            if (!m) continue;
            var out = { text: text, rest: '' };
            p.rest.forEach(function (g) { if (m[g]) out.rest = clean(m[g]); });
            if (p.dayNumber) {
                out.dayNumber = parseInt(m[p.dayNumber], 10);
                if (out.dayNumber < 1) continue;
                out.text = text.slice(0, text.length - (out.rest ? out.rest.length : 0)).replace(/[\s\-–—:|,]+$/, '');
                return out;
            }
            out.day = parseInt(m[p.d], 10);
            if (out.day < 1 || out.day > 31) continue;
            if (p.wd) out.weekday = WEEKDAYS.indexOf(m[p.wd].toLowerCase().slice(0, 3));
            if (p.mo) out.month = MONTHS.indexOf(m[p.mo].toLowerCase().slice(0, 3)) + 1;
            if (p.moNum) out.month = parseInt(m[p.moNum], 10);
            if (out.month !== undefined && (out.month < 1 || out.month > 12)) continue;
            if (p.y && m[p.y]) out.year = parseInt(m[p.y], 10);
            out.text = text.slice(0, text.length - (out.rest ? out.rest.length : 0)).replace(/[\s\-–—:|,]+$/, '');
            return out;
        }
        return null;
    }

    // Dates as whole days since 1970 (UTC), so adding and comparing is easy.
    var DAY_MS = 86400000;
    function toDayNum(y, m, d) {
        var t = Date.UTC(y, m - 1, d);
        var back = new Date(t);
        return back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? Math.round(t / DAY_MS) : null;
    }
    function fromYmd(ymd) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
        return m ? toDayNum(+m[1], +m[2], +m[3]) : null;
    }
    function parts(dayNum) {
        var d = new Date(dayNum * DAY_MS);
        return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay() };
    }
    function ymdOf(dayNum) {
        var p = parts(dayNum);
        return p.y + '-' + pad(p.m) + '-' + pad(p.d);
    }

    // Works out each heading's date, in the order they're read. Headings leave
    // out the year and often the month ("Sun 25 ... Sat May 1 ... Sun 2"), so
    // each one is the date with that day number nearest after the one before
    // it (the trip's start for the first), that falls on its weekday if one is
    // given and in its month if one is given. Returns a day number or null per
    // heading; null when there's nothing to anchor it to (no trip dates and no
    // year anywhere), and the heading is then kept as written.
    function resolveDates(headers, trip) {
        trip = trip || {};
        var start = fromYmd(trip.start);
        var anchor = start;
        if (anchor === null) {
            for (var i = 0; i < headers.length; i++) {
                var h0 = headers[i];
                if (h0 && h0.year && h0.month) { anchor = toDayNum(h0.year, h0.month, h0.day); break; }
            }
        }
        var prev = null;
        return headers.map(function (h) {
            if (!h) return null;
            if (h.dayNumber) {
                return start !== null ? start + h.dayNumber - 1 : null;
            }
            if (h.year && h.month) {
                var exact = toDayNum(h.year, h.month, h.day);
                if (exact !== null) prev = exact;
                return exact;
            }
            var base = prev !== null ? prev : anchor;
            if (base === null) return null;
            var expected = prev !== null ? prev + 1 : base;
            var bp = parts(base);
            var best = null, bestScore = Infinity;
            // Months around the base: a heading is never far from the last.
            for (var k = -2; k <= 13; k++) {
                var y = bp.y + Math.floor((bp.m - 1 + k) / 12);
                var m = ((bp.m - 1 + k) % 12 + 12) % 12 + 1;
                if (h.month && m !== h.month) continue;
                var c = toDayNum(y, m, h.day);
                if (c === null) continue;
                var score = Math.abs(c - expected);
                if (h.weekday !== undefined && parts(c).wd !== h.weekday) score += 100000;
                if (prev !== null && c <= prev) score += 50000;
                if (score < bestScore) { bestScore = score; best = c; }
            }
            if (best !== null) prev = best;
            return best;
        });
    }

    // Lines worth keeping from a cell: no blanks or "------" rules, and a lone
    // "vs" / "or" joins the lines either side ("Kuromon market / Vs /
    // Shinsekai Market" is one choice, not three things to do).
    function tidyLines(lines) {
        var out = [];
        var joinNext = false;
        lines.forEach(function (raw) {
            var line = clean(raw).replace(/^[-•*·–—]\s+/, '');
            if (!line || /^[\s\-–—_=*~.·•]+$/.test(line)) return;
            if (/^(vs\.?|versus|or)$/i.test(line)) {
                if (out.length) { out[out.length - 1] += ' vs '; joinNext = true; }
                return;
            }
            if (joinNext) { out[out.length - 1] += line; joinNext = false; }
            else out.push(line);
        });
        if (joinNext) out[out.length - 1] = out[out.length - 1].replace(/ vs $/, '');
        return out;
    }

    // A table as rows of cells, each cell its lines of text. A merged cell
    // (colspan/rowspan) holds its text in its first slot only, so it isn't
    // counted twice; the other slots are empty.
    function cellLines(el) {
        var lines = [''];
        var BLOCK = /^(P|DIV|LI|H[1-6]|TR|UL|OL|TABLE|BLOCKQUOTE)$/;
        (function walk(node) {
            for (var c = node.firstChild; c; c = c.nextSibling) {
                if (c.nodeType === 3) lines[lines.length - 1] += c.nodeValue;
                else if (c.nodeType === 1) {
                    if (c.tagName === 'BR') { lines.push(''); continue; }
                    if (/^(STYLE|SCRIPT)$/.test(c.tagName)) continue;
                    var block = BLOCK.test(c.tagName);
                    if (block && lines[lines.length - 1] !== '') lines.push('');
                    walk(c);
                    if (block) lines.push('');
                }
            }
        })(el);
        return lines.map(clean).filter(Boolean);
    }
    function tableToGrid(table) {
        var grid = [];
        var rows = Array.prototype.filter.call(table.rows || [], function (tr) {
            // Rows of a table nested in a cell belong to that cell.
            var t = tr.parentNode; while (t && t.tagName !== 'TABLE') t = t.parentNode;
            return t === table;
        });
        rows.forEach(function (tr, r) {
            grid[r] = grid[r] || [];
            var c = 0;
            Array.prototype.forEach.call(tr.cells, function (td) {
                while (grid[r][c] !== undefined) c++;
                var colspan = Math.max(1, parseInt(td.getAttribute('colspan'), 10) || 1);
                var rowspan = Math.max(1, parseInt(td.getAttribute('rowspan'), 10) || 1);
                for (var dr = 0; dr < rowspan; dr++) {
                    grid[r + dr] = grid[r + dr] || [];
                    for (var dc = 0; dc < colspan; dc++) {
                        grid[r + dr][c + dc] = dr === 0 && dc === 0 ? cellLines(td) : [];
                    }
                }
                c += colspan;
            });
        });
        return grid.map(function (row) {
            var out = [];
            for (var i = 0; i < row.length; i++) out[i] = row[i] || [];
            return out;
        });
    }

    // Days from one table, each { header, lines }, in reading order, plus
    // lines that sit under no heading. Two layouts:
    // - a calendar: a row of day headings across, each column's cells below it
    //   belonging to that day until the next row of headings;
    // - a list: one day per row, its heading in some column and the rest of
    //   the row (and any rows after it without a heading) its contents.
    // A cell whose first line is a heading starts that day; its other lines
    // are the day's first contents.
    function gridToDays(grid) {
        var heads = grid.map(function (row) {
            return row.map(function (cell) { return cell.length ? parseDayHeader(cell[0]) : null; });
        });
        var acrossRows = heads.filter(function (row) {
            return row.filter(Boolean).length >= 2;
        }).length;
        var days = [], extras = [];
        var newDay = function (h, cell) {
            var day = { header: h, lines: [] };
            if (h.rest) day.lines.push(h.rest);
            day.lines = day.lines.concat(cell.slice(1));
            days.push(day);
            return day;
        };
        if (acrossRows > 0) {
            var current = [];
            grid.forEach(function (row, r) {
                row.forEach(function (cell, c) {
                    if (!cell.length) return;
                    if (heads[r][c]) current[c] = newDay(heads[r][c], cell);
                    else if (current[c]) current[c].lines = current[c].lines.concat(cell);
                    else extras = extras.concat(cell);
                });
            });
        } else {
            var day = null;
            grid.forEach(function (row, r) {
                var at = heads[r].findIndex(Boolean);
                if (at >= 0) day = newDay(heads[r][at], row[at]);
                row.forEach(function (cell, c) {
                    if (c === at || !cell.length) return;
                    if (day) day.lines = day.lines.concat(cell);
                    else extras = extras.concat(cell);
                });
            });
        }
        return { days: days, extras: extras };
    }

    function formatHeading(h, dayNum) {
        if (dayNum === null || dayNum === undefined) return h.text;
        var p = parts(dayNum);
        var label = DAY_NAMES[p.wd] + ', ' + MONTH_NAMES[p.m - 1] + ' ' + p.d + ', ' + p.y;
        return h.dayNumber ? 'Day ' + h.dayNumber + ' – ' + label : label;
    }

    // The whole paste, as text: one block per day, in date order where every
    // day has a date (same dates merged), then anything that had no day.
    // Null when it doesn't look like a day-by-day plan (under 2 day headings).
    function daysToText(tables, outside, trip) {
        var days = [], extras = [];
        tables.forEach(function (t) { days = days.concat(t.days); extras = extras.concat(t.extras); });
        if (days.length < 2) return null;
        var dates = resolveDates(days.map(function (d) { return d.header; }), trip);
        var allDated = dates.every(function (d) { return d !== null; });
        var order = days.map(function (d, i) { return i; });
        if (allDated) order.sort(function (a, b) { return dates[a] - dates[b] || a - b; });
        var blocks = [], byDate = {};
        order.forEach(function (i) {
            var key = dates[i] !== null ? 'd' + dates[i] : 'i' + i;
            if (!byDate[key]) {
                byDate[key] = { heading: formatHeading(days[i].header, dates[i]), lines: [] };
                blocks.push(byDate[key]);
            }
            byDate[key].lines = byDate[key].lines.concat(days[i].lines);
        });
        var text = blocks.map(function (b) {
            var lines = tidyLines(b.lines);
            return b.heading + (lines.length ? '\n' + lines.map(function (l) { return '- ' + l; }).join('\n') : '');
        }).join('\n\n');
        var loose = tidyLines(extras.concat(outside || []));
        if (loose.length) {
            text += '\n\nNotes with no day (not in the calendar):\n' + loose.map(function (l) { return '- ' + l; }).join('\n');
        }
        var dated = dates.filter(function (d) { return d !== null; });
        return {
            text: text,
            dayCount: blocks.length,
            first: dated.length ? ymdOf(Math.min.apply(null, dated)) : null,
            last: dated.length ? ymdOf(Math.max.apply(null, dated)) : null,
            undated: dates.length - dated.length
        };
    }

    // Pasted HTML -> the text above, or null when there's no table of days in it.
    function convertPastedHtml(html, trip, doc) {
        if (!html || !/<table/i.test(html)) return null;
        var parsed = (doc || new DOMParser()).parseFromString(html, 'text/html');
        var tables = Array.prototype.filter.call(parsed.querySelectorAll('table'), function (t) {
            return !t.parentNode.closest || !t.parentNode.closest('table');
        });
        if (!tables.length) return null;
        // Text around the tables (a title, "Osaka shops: ...") goes at the end.
        tables.forEach(function (t) { t.setAttribute('data-calendar-table', ''); });
        var outsideRoot = parsed.body.cloneNode(true);
        Array.prototype.forEach.call(outsideRoot.querySelectorAll('table[data-calendar-table]'), function (t) { t.remove(); });
        return daysToText(tables.map(function (t) { return gridToDays(tableToGrid(t)); }), cellLines(outsideRoot), trip);
    }

    var api = { parseDayHeader: parseDayHeader, resolveDates: resolveDates, tidyLines: tidyLines, gridToDays: gridToDays, daysToText: daysToText, convertPastedHtml: convertPastedHtml, tableToGrid: tableToGrid, ymdOf: ymdOf };
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
    root.calendarPaste = api;

    // The import page: <textarea data-calendar-paste data-trip-start data-trip-end>.
    var box = document.querySelector('textarea[data-calendar-paste]');
    if (!box) return;
    var note = document.getElementById('calendar-paste-note');
    var fmt = function (ymd) {
        var p = parts(fromYmd(ymd));
        return MONTH_NAMES[p.m - 1].slice(0, 3) + ' ' + p.d;
    };
    box.addEventListener('paste', function (e) {
        var data = e.clipboardData;
        if (!data) return;
        var result;
        try {
            result = convertPastedHtml(data.getData('text/html'), { start: box.dataset.tripStart, end: box.dataset.tripEnd });
        } catch (err) {
            console.error('Calendar paste:', err);
            return; // the browser's own paste goes ahead
        }
        if (!result) return;
        e.preventDefault();
        var plain = data.getData('text/plain');
        var before = box.value.slice(0, box.selectionStart);
        var after = box.value.slice(box.selectionEnd);
        box.value = before + result.text + after;
        box.selectionStart = box.selectionEnd = before.length + result.text.length;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        if (!note) return;
        var span = result.first && result.last ? ' (' + fmt(result.first) + ' – ' + fmt(result.last) + ')' : '';
        note.querySelector('[data-note-text]').textContent =
            'Read your pasted table as a calendar: ' + result.dayCount + ' day' + (result.dayCount === 1 ? '' : 's') + span +
            ', each with its own date. Check it over, then press Find activities.' +
            (result.undated ? ' ' + result.undated + ' heading' + (result.undated === 1 ? ' has' : 's have') + ' no date we could work out, so ' + (result.undated === 1 ? 'it is' : 'they are') + ' kept as written.' : '');
        note.hidden = false;
        var undo = note.querySelector('[data-note-undo]');
        undo.onclick = function () {
            box.value = before + plain + after;
            box.dispatchEvent(new Event('input', { bubbles: true }));
            note.hidden = true;
            box.focus();
        };
    });
})(this);
