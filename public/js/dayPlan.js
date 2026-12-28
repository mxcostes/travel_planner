// Itinerary page: "Reorder and plan", which takes the place of the day's list.
// Shows the day's activities as cards in order, with the travel between them,
// and works out start times (public/js/planSchedule.js) after every change.
// The map beside it (above it on a phone) follows: it is told of each change
// by a dayplan:order event (public/js/dayMap.js). Nothing is saved until Save;
// Cancel throws the changes away.
//
// Travel times come from the server (POST .../itinerary/travel-times), only
// for the pairs needed: the neighbouring ones while ordering by hand, all of
// them for Auto order. One that can't be had is left blank to type in.
(function () {
    var planner = document.getElementById('day-plan');
    var dataEl = document.getElementById('day-plan-data');
    var openBtn = document.getElementById('day-plan-open');
    if (!planner || !openBtn || !dataEl || !window.PlanSchedule) return;

    var PS = window.PlanSchedule;
    var START = PS.START;
    var MAX_AUTO_STOPS = 30; // every pair of them is looked up
    var DEFAULTS = { from: '09:00', to: '21:00', buffer: 10, mode: 'driving' };
    var ERRORS = {
        no_location: 'No location saved',
        no_route: 'No route found',
        limit: 'Travel time limit reached, try again in an hour',
        failed: 'Couldn\'t look up the travel time'
    };

    var data = JSON.parse(dataEl.textContent);
    var page = planner.closest('.itinerary-page');
    var mapPanel = document.getElementById('day-map-panel');
    var onMap = {};      // ids with a pin, numbered in the plan's order
    try {
        JSON.parse(document.getElementById('day-map-data').textContent).stops.forEach(function (s) { onMap[s.id] = true; });
    } catch (e) { /* no map data: no numbers */ }
    var tripId = planner.getAttribute('data-trip-id');
    var SAVE_KEY = 'kosmos.dayPlan.' + tripId + '.' + (planner.getAttribute('data-date') || 'day' + planner.getAttribute('data-day'));
    var el = function (name) { return document.getElementById('day-plan-' + name); };
    var startSelect = el('start'), placeInput = el('place'), modeSelect = el('mode');
    var fromInput = el('from'), toInput = el('to'), bufferInput = el('buffer');
    var listEl = el('list'), unfitEl = el('unfit'), unfitList = el('unfit-list');
    var warningsEl = el('warnings'), statusEl = el('status'), autoBtn = el('auto'), applyBtn = el('apply');
    var summaryEl = el('summary');

    var stops = {};      // id -> { id, name, location, placed, duration, locked, start, ... }
    var order = [];      // ids, in the order shown
    var unfit = [];      // [{ id, reason }]
    var typed = {};      // minutes typed in, by leg
    var fetched = {};    // minutes or errors from the server, by mode, start and leg
    var waiting = {};    // legs being looked up
    var busy = false;    // Auto order or Apply running
    var rows = {};       // the last layout, by id
    var drawing = false; // redrawing the list, which takes the focus off its boxes
    var session = 0;     // answers for a plan since closed are ignored
    var changed = false; // something to lose by leaving the page
    var numbers = {};    // pin numbers, by id
    var shownOnMap = ''; // the order last sent to the map

    function make(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function icon(name) {
        var i = make('i', 'bi bi-' + name);
        i.setAttribute('aria-hidden', 'true');
        return i;
    }
    function span(minutes) {
        var h = Math.floor(minutes / 60);
        var m = minutes % 60;
        return h ? h + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min';
    }

    // ---- Settings ---------------------------------------------------------

    function startPlace() {
        var value = startSelect.value;
        if (value === 'none') return '';
        return value === 'other' ? placeInput.value.trim() : data.starts[Number(value)].location;
    }
    function number(input, fallback, min, max) {
        var n = Math.round(Number(input.value));
        return input.value.trim() !== '' && isFinite(n) && n >= min && n <= max ? n : fallback;
    }
    function options() {
        var from = PS.toMinutes(fromInput.value);
        var to = PS.toMinutes(toInput.value);
        return {
            dayStart: from === null ? PS.toMinutes(DEFAULTS.from) : from,
            dayEnd: to === null ? PS.toMinutes(DEFAULTS.to) : (to === 0 ? 1440 : to), // 00:00 is midnight
            buffer: number(bufferInput, DEFAULTS.buffer, 0, 240),
            hasStart: !!startPlace(),
            travel: minutesFor
        };
    }

    // What was last applied on this device: settings and typed travel times,
    // so reopening the day gives the same times again.
    function savedSettings() {
        try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch (e) { return {}; }
    }
    function saveSettings() {
        try {
            localStorage.setItem(SAVE_KEY, JSON.stringify({
                from: fromInput.value, to: toInput.value, buffer: bufferInput.value, mode: modeSelect.value,
                start: startSelect.value === 'none' ? 'none' : startPlace(), typed: typed,
                before: order.filter(function (id) { return stops[id].before; })
            }));
        } catch (e) { /* private mode: the defaults next time */ }
    }

    // ---- Travel times -----------------------------------------------------

    // Typed minutes belong to the mode and, from the starting point, to the
    // place. A stop with no location can't be looked up from anywhere, so the
    // minutes typed to (or from) it hold whichever stop is on the other side.
    function typedKeys(from, to) {
        var mode = modeSelect.value + '|';
        var origin = from === START ? START + ':' + startPlace() : from;
        var keys = [mode + origin + '>' + to];
        if (!stops[to].placed) keys.push(mode + '*>' + to);
        if (from !== START && !stops[from].placed) keys.push(mode + from + '>*');
        return keys;
    }
    function typedMinutes(from, to) {
        var keys = typedKeys(from, to);
        for (var i = 0; i < keys.length; i++) if (keys[i] in typed) return typed[keys[i]];
        return null;
    }
    function setTyped(from, to, minutes) {
        typedKeys(from, to).forEach(function (key) {
            if (minutes === null) delete typed[key];
            else typed[key] = minutes;
        });
    }
    function fetchKey(from, to) {
        return modeSelect.value + '|' + (from === START ? startPlace() : '') + '|' + from + '>' + to;
    }
    function lookedUp(from, to) {
        if (!stops[to].placed || (from !== START && !stops[from].placed)) return { error: 'no_location' };
        return fetched[fetchKey(from, to)] || null;
    }
    function minutesFor(from, to) {
        var own = typedMinutes(from, to);
        if (own !== null) return own;
        var found = lookedUp(from, to);
        return found && typeof found.minutes === 'number' ? found.minutes : null;
    }

    // For showing the day: travel that can't be had counts as none, and its leg
    // says so. A day's activities are kept in order of time, so one left
    // without a time would lose the place it was given. Auto order, which
    // compares routes, does without this.
    function minutesOrNone(from, to) {
        var minutes = minutesFor(from, to);
        return minutes === null && (lookedUp(from, to) || {}).error ? 0 : minutes;
    }

    // Looks up whichever of these legs aren't known yet.
    function fetchLegs(pairs) {
        var keys = {};
        var needed = pairs.filter(function (p) {
            if (p[0] === START && !startPlace()) return false;
            var key = fetchKey(p[0], p[1]);
            if (typedMinutes(p[0], p[1]) !== null || lookedUp(p[0], p[1]) || waiting[key] || keys[key]) return false;
            return (keys[key] = true);
        });
        if (!needed.length) return Promise.resolve();
        var asked = needed.map(function (p) { return { leg: p[0] + '>' + p[1], key: fetchKey(p[0], p[1]) }; });
        asked.forEach(function (a) { waiting[a.key] = true; });

        function finish(times) {
            asked.forEach(function (a) {
                delete waiting[a.key];
                fetched[a.key] = (times && times[a.leg]) || { error: 'failed' };
            });
        }
        return fetch('/trips/' + encodeURIComponent(tripId) + '/itinerary/travel-times', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ mode: modeSelect.value, start: startPlace(), pairs: needed })
        }).then(function (response) {
            if (response.status === 429) {
                var limited = {};
                asked.forEach(function (a) { limited[a.leg] = { error: 'limit' }; });
                return { times: limited };
            }
            return response.json();
        }).then(function (body) { finish(body.times); }, function () { finish(null); });
    }

    function neighbours() {
        return order.map(function (id, i) { return [i ? order[i - 1] : START, id]; });
    }
    function anyWaiting() { return Object.keys(waiting).length > 0; }

    // ---- Changing the plan -----------------------------------------------

    function refresh(focus) {
        var now = session;
        changed = true;
        statusEl.textContent = ''; // about the order before this change
        var pending = fetchLegs(neighbours());
        render(focus);
        pending.then(function () {
            if (now === session) render();
        });
    }

    function move(id, to) {
        var from = order.indexOf(id);
        unfit = unfit.filter(function (u) { return u.id !== id; });
        if (from !== -1) {
            order.splice(from, 1);
            if (to > from) to--;
        }
        order.splice(Math.max(0, Math.min(to, order.length)), 0, id);
    }

    // Moved by hand. A locked stop would keep the time that put it in its old
    // place, so it lets go of it and takes one that fits the new place: put
    // before a locked stop, the latest that still gets there on time.
    function reorder(id, to, focus) {
        var stop = stops[id];
        var was = stop.locked;
        stop.locked = false;
        stop.start = null;
        move(id, to);
        var next = stops[order[order.indexOf(id) + 1]];
        stop.before = !!next && (next.locked || !!next.before);
        refresh(focus);
        if (was) statusEl.textContent = '“' + stop.name + '” was unlocked so its time can follow the new order.';
    }

    // Locks a stop at a time typed in, and puts it where that time comes in
    // the day. Clearing the time unlocks it.
    function setTime(id, start) {
        var stop = stops[id];
        stop.locked = start !== null;
        stop.start = start;
        stop.before = false;
        if (stop.locked) move(id, PS.placeFor(order.map(function (other) { return rows[other]; }), id, start));
    }

    function setBusy(on, text) {
        busy = on;
        statusEl.textContent = text || '';
        statusEl.classList.remove('text-danger');
        render();
    }
    function fail(text) {
        setBusy(false, text);
        statusEl.classList.add('text-danger');
    }

    function autoOrder() {
        var ids = order.concat(unfit.map(function (u) { return u.id; }));
        if (ids.length > MAX_AUTO_STOPS) {
            fail('Auto order handles up to ' + MAX_AUTO_STOPS + ' activities a day.');
            return;
        }
        var opts = options();
        if (opts.dayEnd <= opts.dayStart) return;
        var pairs = [];
        ids.forEach(function (a) {
            pairs.push([START, a]);
            ids.forEach(function (b) {
                // Two locked stops keep their order, so only that way round matters.
                var backwards = stops[a].locked && stops[b].locked && stops[a].start > stops[b].start;
                if (a !== b && !backwards) pairs.push([a, b]);
            });
        });
        var now = session;
        setBusy(true, 'Comparing routes…');
        fetchLegs(pairs).then(function () {
            if (now !== session) return;
            var result = PS.autoOrder(ids.map(function (id) { return stops[id]; }), options());
            order = result.order;
            ids.forEach(function (id) { stops[id].before = false; });
            unfit = result.unfit;
            setBusy(false);
            refresh();
            var locked = ids.filter(function (id) { return stops[id].locked; }).length;
            if (locked === ids.length) statusEl.textContent = 'Every activity is locked, so none could move.';
            else if (!unfit.length) statusEl.textContent = 'Ordered by travel time' + (locked ? ' around ' + locked + ' locked.' : '.');
        });
    }

    function apply() {
        if (applyBtn.disabled) return; // a time just typed still needs its travel looked up
        var items = order.map(function (id) { return { id: id, start: PS.toTime(rows[id].start) }; })
            .concat(unfit.map(function (u) { return { id: u.id, start: null }; }))
            .map(function (item) {
                var stop = stops[item.id];
                item.locked = stop.locked;
                if (stop.duration !== stop.savedDuration) item.duration = stop.duration;
                return item;
            });
        var now = session;
        setBusy(true, 'Saving…');
        fetch('/trips/' + encodeURIComponent(tripId) + '/itinerary/plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                date: planner.getAttribute('data-date') || undefined,
                day: planner.getAttribute('data-day') || undefined,
                version: data.version,
                items: items
            })
        }).then(function (response) {
            if (response.ok) {
                saveSettings();
                changed = false;
                window.location.replace(planner.getAttribute('data-back'));
                return;
            }
            return response.json().catch(function () { return {}; }).then(function (body) {
                if (now === session) fail(body.error || 'Couldn\'t save the plan. Nothing was changed.');
            });
        }).catch(function () {
            if (now === session) fail('Couldn\'t reach the server to save the plan. Check your connection, then reload the page.');
        });
    }

    // ---- Drawing -----------------------------------------------------------

    function warningText(w) {
        var name = '“' + stops[w.id].name + '”';
        var other = w.otherId === undefined ? '' : '“' + stops[w.otherId].name + '”';
        return {
            late: 'This order makes you ' + span(w.minutes) + ' late for ' + name + '.',
            close: other + ' and ' + name + ' are too close together: you\'d be ' + span(w.minutes) + ' late for ' + name + '.',
            overlap: other + ' and ' + name + ' are both locked and overlap by ' + span(w.minutes) + '.',
            tight: 'You\'d reach ' + name + ' on time, but ' + span(w.minutes) + ' short of your buffer.',
            dayStart: name + ' starts ' + span(w.minutes) + ' before your day does, to be in time for what follows.',
            dayEnd: name + ' ends ' + span(w.minutes) + ' after your day does.'
        }[w.type];
    }

    function drawWarnings(list) {
        var lines = list.map(function (w) {
            var bad = ['tight', 'dayStart', 'dayEnd'].indexOf(w.type) === -1;
            // A clash with a locked time: offer to let the later of the two move.
            var later = w.otherId !== undefined && order.indexOf(w.otherId) > order.indexOf(w.id) ? w.otherId : w.id;
            return { text: warningText(w), bad: bad, unlock: bad && stops[later].locked ? later : null };
        });
        var opts = options();
        if (opts.dayEnd <= opts.dayStart) lines.unshift({ text: 'The day has to end after it starts.', bad: true });
        if (!anyWaiting()) {
            var blank = order.filter(function (id) { return PS.toTime(rows[id].start) === null; }).length;
            if (blank) {
                lines.push({ text: (blank === 1 ? '1 activity has' : blank + ' activities have') +
                    ' no start time, because the day runs past midnight. Move them earlier, or shorten something.' });
            }
        }
        var text = lines.map(function (l) { return l.text; }).join('\n');
        if (warningsEl.dataset.text === text) return; // don't read the same warnings out again
        warningsEl.dataset.text = text;
        warningsEl.textContent = '';
        lines.forEach(function (line) {
            var box = make('div', 'alert py-2 small mb-2 ' + (line.bad ? 'alert-danger' : 'alert-warning'), line.text);
            if (line.unlock) {
                var fix = make('button', 'btn btn-link btn-sm p-0 ms-1 align-baseline alert-link', 'Let “' + stops[line.unlock].name + '” move later');
                fix.type = 'button';
                fix.addEventListener('click', function () {
                    if (busy) return;
                    stops[line.unlock].locked = false;
                    stops[line.unlock].start = null;
                    refresh('lock-' + line.unlock);
                });
                box.appendChild(fix);
            }
            warningsEl.appendChild(box);
        });
    }

    function drawLeg(from, id) {
        var row = rows[id];
        var box = make('div', 'day-plan-leg small text-muted');
        if (from === START && !startPlace()) return box;

        var mine = typedMinutes(from, id);
        var found = lookedUp(from, id);
        var loading = mine === null && !found;
        var error = mine === null && found && found.error;

        var how = make('span', '', modeSelect.value === 'walking' ? '🚶' : '🚗');
        how.setAttribute('aria-hidden', 'true');
        box.appendChild(how);
        var input = make('input', 'form-control form-control-sm' + (error ? ' is-invalid' : ''));
        input.type = 'number';
        input.min = 0;
        input.max = 1439;
        input.dataset.focus = 'leg-' + id;
        input.value = row.travel === null || error ? '' : row.travel;
        input.placeholder = loading ? '…' : '?';
        input.disabled = busy;
        var fromName = from === START ? 'the starting point' : stops[from].name;
        input.setAttribute('aria-label', 'Travel minutes from ' + fromName + ' to ' + stops[id].name);
        input.title = 'Type your own minutes; clear it to use the looked-up time';
        input.addEventListener('change', function () {
            setTyped(from, id, input.value.trim() === '' ? null : number(input, null, 0, 1439));
            refresh();
        });
        box.appendChild(input);
        box.appendChild(make('span', '', 'min' + (mine !== null ? ' (typed)' : '')));
        if (loading) box.appendChild(make('span', '', '· looking up…'));
        if (error) box.appendChild(make('span', 'text-danger', '· ' + ERRORS[error] + ', so none is counted. Type the minutes.'));
        if (row.leaveBy !== null && row.leaveBy >= 0) box.appendChild(make('span', '', '· leave by ' + PS.toTime(row.leaveBy)));
        return box;
    }

    function button(label, iconName, focusKey, onClick, disabled) {
        var b = make('button', 'btn btn-sm btn-outline-secondary');
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.dataset.focus = focusKey;
        b.disabled = !!disabled || busy;
        b.appendChild(icon(iconName));
        b.addEventListener('click', onClick);
        return b;
    }

    // The start time, which can be typed over. Taken on Enter or on leaving the
    // box: a time box reports a change after every digit.
    function drawTime(id, time) {
        var stop = stops[id];
        var input = make('input', 'form-control form-control-sm day-plan-time fw-semibold');
        input.type = 'time';
        input.value = time || '';
        input.disabled = busy;
        input.dataset.focus = 'time-' + id;
        input.setAttribute('aria-label', 'Start time of ' + stop.name);
        input.title = stop.locked ? 'Locked at this time; clear it to unlock' : 'Type a time to lock it there';
        function take(focus) {
            if (drawing || input.value === (time || '') && !input.validity.badInput) return;
            // A half-typed time puts the old one back.
            if (!input.validity.badInput) setTime(id, PS.toMinutes(input.value));
            refresh(focus);
        }
        input.addEventListener('blur', function (e) {
            var next = e.relatedTarget && e.relatedTarget.dataset.focus;
            if (pressing) held = function () { take(next); };
            else take(next);
        });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') take('time-' + id);
        });
        return input;
    }

    function drawCard(id, index) {
        var stop = stops[id];
        var row = index === null ? null : rows[id];
        var time = row ? PS.toTime(row.start) : null;
        var card = make('div', 'card day-plan-card' + (stop.locked ? ' is-locked' : ''));
        card.dataset.activityRow = id; // dayMap.js highlights it when its pin is open
        var body = make('div', 'card-body p-2');
        var top = make('div', 'd-flex align-items-center gap-2');
        var bottom = make('div', 'd-flex flex-wrap align-items-center gap-2 mt-2');

        var handle = make('span', 'day-plan-handle text-muted');
        handle.appendChild(icon('grip-vertical'));
        handle.draggable = !busy;
        handle.title = 'Drag to reorder';
        handle.addEventListener('dragstart', function (e) {
            dragging = id;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(id));
            e.dataTransfer.setDragImage(card, 12, 12);
            setTimeout(function () { card.classList.add('is-dragging'); }, 0);
        });
        handle.addEventListener('dragend', endDrag);
        top.appendChild(handle);

        if (numbers[id]) {
            var pin = make('button', 'map-pin-number flex-shrink-0', String(numbers[id]));
            pin.type = 'button';
            pin.dataset.mapPin = id; // dayMap.js opens it
            pin.dataset.focus = 'pin-' + id;
            pin.title = 'Pin ' + numbers[id] + ' - show on the map';
            pin.setAttribute('aria-label', 'Pin ' + numbers[id] + ': show ' + stop.name + ' on the map');
            top.appendChild(pin);
        } else {
            var off = make('span', 'map-pin-number is-off flex-shrink-0', '–');
            off.title = 'No location, so it isn\'t on the map';
            top.appendChild(off);
        }

        bottom.appendChild(drawTime(id, time));

        var text = make('div', 'flex-grow-1 day-plan-text');
        text.appendChild(make('div', 'fw-semibold', stop.name));
        text.appendChild(make('div', 'small text-muted', stop.location || 'No location'));
        top.appendChild(text);

        var duration = make('div', 'day-plan-duration');
        var minutes = make('input', 'form-control form-control-sm');
        minutes.type = 'number';
        minutes.min = 1;
        minutes.max = 1439;
        minutes.value = stop.duration;
        minutes.disabled = busy;
        minutes.dataset.focus = 'duration-' + id;
        minutes.setAttribute('aria-label', 'Minutes at ' + stop.name);
        if (stop.assumed && stop.duration === stop.savedDuration) minutes.title = 'No duration saved, so 60 minutes is assumed';
        minutes.addEventListener('change', function () {
            stop.duration = number(minutes, stop.duration, 1, 1439);
            refresh();
        });
        duration.appendChild(minutes);
        duration.appendChild(make('span', 'small text-muted', 'min'));
        bottom.appendChild(duration);

        var buttons = make('div', 'btn-group');
        if (index === null) {
            buttons.appendChild(button('Add ' + stop.name + ' to the plan', 'plus-lg', 'add-' + id, function () {
                move(id, order.length);
                refresh('up-' + id);
            }));
        } else {
            var lock = button(stop.locked ? 'Unlock ' + stop.name + ' so its time can change' : 'Lock ' + stop.name + ' at this time',
                stop.locked ? 'lock-fill' : 'unlock', 'lock-' + id, function () {
                    stop.locked = !stop.locked;
                    stop.before = false;
                    stop.start = stop.locked ? row.start : null;
                    refresh();
                }, !stop.locked && time === null);
            lock.setAttribute('aria-pressed', String(stop.locked));
            lock.classList.add('day-plan-lock');
            lock.appendChild(make('span', 'ms-1', stop.locked ? 'Locked' : 'Lock'));
            if (stop.locked) lock.classList.replace('btn-outline-secondary', 'btn-secondary');
            lock.classList.add('ms-auto');
            bottom.appendChild(lock);
            buttons.appendChild(button('Move ' + stop.name + ' up', 'arrow-up', 'up-' + id, function () {
                reorder(id, index - 1, 'up-' + id);
            }, index === 0));
            buttons.appendChild(button('Move ' + stop.name + ' down', 'arrow-down', 'down-' + id, function () {
                reorder(id, index + 2, 'down-' + id);
            }, index === order.length - 1));
        }
        top.appendChild(buttons);
        body.appendChild(top);
        body.appendChild(bottom);
        card.appendChild(body);
        return card;
    }

    function render(focus) {
        var active = document.activeElement;
        var key = focus || (active && planner.contains(active) && active.dataset.focus) || null;

        var shown = options();
        shown.travel = minutesOrNone;
        var plan = PS.layout(order.map(function (id) { return stops[id]; }), shown);
        rows = {};
        plan.rows.forEach(function (row) { rows[row.id] = row; });
        var ids = order.concat(unfit.map(function (u) { return u.id; }));
        numbers = {};
        ids.filter(function (id) { return onMap[id]; }).forEach(function (id, i) { numbers[id] = i + 1; });

        drawing = true;
        listEl.textContent = '';
        order.forEach(function (id, i) {
            var item = make('li', 'day-plan-item');
            item.dataset.id = id;
            item.appendChild(drawLeg(i ? order[i - 1] : START, id));
            if (rows[id].free > 0) item.appendChild(make('div', 'day-plan-free small', 'Free time: ' + span(rows[id].free)));
            item.appendChild(drawCard(id, i));
            listEl.appendChild(item);
        });
        if (!order.length && !unfit.length) listEl.appendChild(make('li', 'text-muted', 'No activities on this day yet. Add some, then plan it here.'));

        unfitEl.hidden = !unfit.length;
        unfitList.textContent = '';
        drawing = false;
        unfit.forEach(function (u) {
            var item = make('li', 'mb-2');
            item.appendChild(drawCard(u.id, null));
            item.appendChild(make('div', 'small text-muted', u.reason === 'travel'
                ? 'No travel time to it. Add it to the plan and type the minutes.'
                : 'Not enough time in the day.'));
            unfitList.appendChild(item);
        });

        drawWarnings(plan.warnings);
        showOnMap(ids);
        var opts = options();
        summaryEl.textContent = 'Day from ' + PS.toTime(opts.dayStart) + ' to ' + toInput.value + ', ' +
            (modeSelect.value === 'walking' ? 'walking' : 'driving') +
            (startPlace() ? ' from ' + (startSelect.value === 'other' ? startPlace() : data.starts[Number(startSelect.value)].label) : '');
        var nothing = !order.length && !unfit.length;
        autoBtn.disabled = busy || nothing || opts.dayEnd <= opts.dayStart;
        applyBtn.disabled = busy || nothing || anyWaiting();

        if (key) {
            var again = planner.querySelector('[data-focus="' + key + '"]');
            // At the end of the list that arrow is off; the other one isn't.
            if (again && again.disabled) again = planner.querySelector('[data-focus="' + key.replace(/^(up|down)/, function (m) { return m === 'up' ? 'down' : 'up'; }) + '"]');
            if (again && again !== document.activeElement) again.focus({ preventScroll: !focus });
        }
    }

    function showOnMap(ids, closing) {
        var times = {};
        ids.forEach(function (id) { times[id] = closing ? savedTime(id) : rows[id] ? PS.toTime(rows[id].start) : null; });
        var detail = { ids: ids, times: times, mode: closing ? null : modeSelect.value.toUpperCase(), start: closing ? null : startPlace() };
        var key = JSON.stringify(detail);
        if (key === shownOnMap) return;
        detail.fit = !shownOnMap;
        shownOnMap = key;
        mapPanel.dispatchEvent(new CustomEvent('dayplan:order', { detail: detail }));
    }
    function savedTime(id) {
        return data.stops.filter(function (s) { return s.id === id; })[0].start;
    }

    // Leaving a time box by pressing a button: redrawing right away could move
    // the button from under the pointer and lose the click, so the new time is
    // held until the click arrives, and taken just before it.
    var pressing = false;
    var held = null;
    function takeHeld() {
        var take = held;
        held = null;
        if (take) take();
    }
    document.addEventListener('pointerdown', function () { pressing = true; }, true);
    ['pointerup', 'pointercancel'].forEach(function (type) {
        document.addEventListener(type, function () {
            pressing = false;
            // No click follows a press released elsewhere. A drag takes it in endDrag.
            if (type === 'pointerup') setTimeout(takeHeld, 0);
        }, true);
    });
    planner.addEventListener('click', function (e) {
        if (!held) return;
        takeHeld();
        // A button on a card was redrawn, and may mean something else by now.
        if (!planner.contains(e.target)) e.stopPropagation();
    }, true);

    // ---- Dragging -----------------------------------------------------------

    var dragging = null;
    function clearMarks() {
        listEl.querySelectorAll('.drop-before, .drop-after').forEach(function (n) { n.classList.remove('drop-before', 'drop-after'); });
    }
    function endDrag() {
        dragging = null;
        clearMarks();
        planner.querySelectorAll('.is-dragging').forEach(function (n) { n.classList.remove('is-dragging'); });
        takeHeld();
    }
    // Where a drop at this height goes: before the first card whose middle is below it.
    function dropIndex(y) {
        var cards = listEl.querySelectorAll('.day-plan-item .day-plan-card');
        for (var i = 0; i < cards.length; i++) {
            var box = cards[i].getBoundingClientRect();
            if (y < box.top + box.height / 2) return i;
        }
        return cards.length;
    }
    listEl.addEventListener('dragover', function (e) {
        if (dragging === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        clearMarks();
        var items = listEl.querySelectorAll('.day-plan-item');
        var i = dropIndex(e.clientY);
        if (i < items.length) items[i].classList.add('drop-before');
        else if (items.length) items[items.length - 1].classList.add('drop-after');
    });
    listEl.addEventListener('dragleave', function (e) {
        if (!listEl.contains(e.relatedTarget)) clearMarks();
    });
    listEl.addEventListener('drop', function (e) {
        if (dragging === null) return;
        e.preventDefault();
        var id = dragging;
        var to = dropIndex(e.clientY);
        endDrag();
        if (to === order.indexOf(id) || to === order.indexOf(id) + 1) return; // dropped where it was
        reorder(id, to);
    });

    // ---- Opening and closing -------------------------------------------------

    function open() {
        session++;
        held = null;
        var saved = savedSettings();
        typed = Object.assign({}, saved.typed);
        fetched = {};
        waiting = {};
        unfit = [];
        stops = {};
        order = data.stops.map(function (s) {
            stops[s.id] = {
                id: s.id, name: s.name, location: s.location, placed: s.placed, assumed: s.assumed,
                duration: s.duration, savedDuration: s.duration,
                locked: s.locked, start: s.locked ? PS.toMinutes(s.start) : null,
                before: !s.locked && (saved.before || []).indexOf(s.id) !== -1
            };
            return s.id;
        });

        fromInput.value = saved.from || DEFAULTS.from;
        toInput.value = saved.to || DEFAULTS.to;
        bufferInput.value = saved.buffer !== undefined && saved.buffer !== '' ? saved.buffer : DEFAULTS.buffer;
        modeSelect.value = saved.mode === 'walking' ? 'walking' : DEFAULTS.mode;

        startSelect.textContent = '';
        data.starts.forEach(function (s, i) { startSelect.appendChild(new Option(s.label, i)); });
        startSelect.appendChild(new Option('Another place…', 'other'));
        startSelect.appendChild(new Option('No starting point', 'none'));
        startSelect.value = data.starts.length ? '0' : 'none';
        placeInput.value = '';
        if (saved.start === 'none') startSelect.value = 'none';
        else if (saved.start) {
            var known = data.starts.findIndex(function (s) { return s.location === saved.start; });
            startSelect.value = known !== -1 ? String(known) : 'other';
            if (known === -1) placeInput.value = saved.start;
        }
        placeInput.hidden = startSelect.value !== 'other';
        shownOnMap = '';
        planner.hidden = false;
        page.classList.add('is-planning'); // hides the list and what else is in the way
        // A phone shows the map above the plan; a wide screen has it alongside,
        // unless it was closed there.
        if (!wide.matches && Object.keys(onMap).length) bootstrap.Collapse.getOrCreateInstance(mapPanel, { toggle: false }).show();
        setBusy(false);
        refresh();
        changed = false;
        planner.focus({ preventScroll: true });
        if (!wide.matches) page.scrollIntoView({ block: 'start' });
    }

    function close() {
        session++;
        held = null;
        changed = false;
        showOnMap(data.stops.map(function (s) { return s.id; }), true);
        planner.hidden = true;
        page.classList.remove('is-planning');
        if (!wide.matches) bootstrap.Collapse.getOrCreateInstance(mapPanel, { toggle: false }).hide();
        openBtn.focus();
    }

    var wide = window.matchMedia('(min-width: 992px)'); // list and map side by side
    openBtn.addEventListener('click', open);
    el('cancel').addEventListener('click', close);
    window.addEventListener('beforeunload', function (e) {
        if (changed) e.preventDefault();
    });

    startSelect.addEventListener('change', function () {
        placeInput.hidden = startSelect.value !== 'other';
        if (!placeInput.hidden) placeInput.focus();
        refresh();
    });
    // A picked Places suggestion fills the box without a change event, so
    // look again when the box is left.
    var lastPlace = '';
    placeInput.addEventListener('focus', function () { lastPlace = startPlace(); });
    placeInput.addEventListener('blur', function () {
        setTimeout(function () { if (startPlace() !== lastPlace) refresh(); }, 200);
    });
    modeSelect.addEventListener('change', function () { refresh(); });
    [fromInput, toInput, bufferInput].forEach(function (input) {
        input.addEventListener('change', function () { refresh(); });
    });
    autoBtn.addEventListener('click', autoOrder);
    applyBtn.addEventListener('click', apply);
})();
