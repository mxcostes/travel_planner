// Itinerary import review: what's ticked, how many that makes, and one-line
// summaries that follow the fields behind Edit
// (views/partials/import_review_item.ejs). Without it the form still saves
// what its boxes and radios say.
(function () {
    var form = document.getElementById('import-review-form');
    if (!form) return;
    var save = form.querySelector('[data-save]');
    var start = form.getAttribute('data-trip-start');
    var end = form.getAttribute('data-trip-end');
    var all = function (root, selector) { return Array.prototype.slice.call(root.querySelectorAll(selector)); };
    var items = all(form, '[data-review-item]');
    var tickOf = function (item) { return item.querySelector('[data-tick]'); };

    // ---- Ticks -------------------------------------------------------------

    // An item that matches a saved one posts its radios, not its tick.
    // Ticking picks the suggested choice; unticking keeps the saved one.
    function followTick(item) {
        var tick = tickOf(item);
        var want = !tick.checked ? 'skip' : tick.getAttribute('data-identical') ? 'add' : 'update';
        all(item, 'input[type="radio"]').forEach(function (radio) {
            if (radio.value.split(':')[0] === want) radio.checked = true;
        });
    }

    function refresh() {
        var picked = 0;
        items.forEach(function (item) {
            var on = tickOf(item).checked;
            if (on) picked++;
            item.classList.toggle('is-left-out', !on);
            // Only what will be saved has to be filled in.
            all(item, '[data-needed]').forEach(function (input) { input.required = on; });
        });
        all(form, '[data-review-group]').forEach(function (group) {
            var ticks = all(group, '[data-tick]');
            var on = ticks.filter(function (t) { return t.checked; }).length;
            var box = group.querySelector('[data-tick-all]');
            box.checked = on === ticks.length;
            box.indeterminate = on > 0 && on < ticks.length;
        });
        save.textContent = picked ? 'Save ' + picked + ' selected' : 'Nothing selected';
        save.disabled = picked === 0;
    }

    // ---- Summaries ---------------------------------------------------------

    function dateText(ymd) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
        return new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    }

    function clock(time) {
        var m = /^(\d{2}):(\d{2})/.exec(time);
        return m ? (Number(m[1]) % 12 || 12) + ':' + m[2] + (Number(m[1]) < 12 ? ' AM' : ' PM') : 'No time';
    }

    function summarise(item) {
        var value = function (name) {
            var input = item.querySelector('[data-field="' + name + '"]');
            return input ? input.value.trim() : '';
        };
        var show = function (name, text) {
            var slot = item.querySelector('[data-show="' + name + '"]');
            if (slot) slot.textContent = text;
        };
        var kind = item.getAttribute('data-review-item');
        var facts;
        if (kind === 'itinerary') {
            var date = value('date');
            var first = item.querySelector('[data-field="date"]').defaultValue;
            // A row under a day's heading only gives its date once that differs.
            facts = [(date !== first || item.hasAttribute('data-undated')) && dateText(date), clock(value('time')), value('type'), value('location')];
            var note = item.querySelector('[data-date-note]');
            var outside = date && start && end && (date < start || date > end);
            note.hidden = Boolean(date) && !outside;
            note.textContent = (date ? dateText(date) + ' is outside the trip' : 'No date') +
                ", so it won't show on the itinerary. Use Edit to " + (date ? 'change it.' : 'set one.');
        } else if (kind === 'stops') {
            facts = [[dateText(value('arrive')), dateText(value('leave'))].filter(Boolean).join(' to ')];
        } else {
            var amount = parseFloat(value('amount'));
            facts = [isNaN(amount) ? 'No amount' : amount.toFixed(2) + ' ' + (value('currency').toUpperCase() || 'USD'), value('type'), dateText(value('date'))];
        }
        show('name', value('name') || (kind === 'expenses' ? value('type') : 'No name'));
        show('facts', facts.filter(Boolean).join(' · '));
        show('details', value('details'));
    }

    // ---- Events ------------------------------------------------------------

    form.addEventListener('change', function (e) {
        var target = e.target;
        var item = target.closest('[data-review-item]');
        if (target.hasAttribute('data-tick-all')) {
            items.filter(function (i) { return target.closest('[data-review-group]').contains(i); }).forEach(function (i) {
                tickOf(i).checked = target.checked;
                followTick(i);
            });
        } else if (target.hasAttribute('data-tick')) {
            followTick(item);
        } else if (target.type === 'radio') {
            tickOf(item).checked = target.value !== 'skip';
        } else if (item) {
            summarise(item);
        }
        refresh();
    });
    form.addEventListener('input', function (e) {
        var item = e.target.closest('[data-review-item]');
        if (item && e.target.hasAttribute('data-field')) summarise(item);
    });

    // The browser can't point at a field that is folded away: open it first.
    form.addEventListener('invalid', function (e) {
        var fold = e.target.closest('.collapse:not(.show)');
        if (!fold) return;
        e.preventDefault();
        fold.addEventListener('shown.bs.collapse', function () { e.target.reportValidity(); }, { once: true });
        bootstrap.Collapse.getOrCreateInstance(fold, { toggle: false }).show();
    }, true);

    // Coming back with the Back button, the browser restores what was typed.
    window.addEventListener('pageshow', function (e) {
        var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
        if (e.persisted || (nav && nav.type === 'back_forward')) items.forEach(summarise);
        refresh();
    });
    refresh();
})();
