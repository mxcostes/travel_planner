// Activities page: each stop's cards sit in a <details data-stop-key> that the
// user can fold away. Remember which ones are folded (per trip + stop) so the
// page comes back the way they left it. A [data-stops-toggle] button folds or
// unfolds them all: "Collapse all" while any is open, else "Expand all".
(function () {
    'use strict';
    var STORE = 'kosmos:activity-stops-closed';

    function read() {
        try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
    }
    function write(closed) {
        try { localStorage.setItem(STORE, JSON.stringify(closed)); } catch (e) { /* private mode, full */ }
    }

    var stops = Array.prototype.slice.call(document.querySelectorAll('details[data-stop-key]'));
    var toggle = document.querySelector('[data-stops-toggle]');

    function anyOpen() {
        return stops.some(function (stop) { return stop.open; });
    }
    function updateToggle() {
        if (!toggle) return;
        var open = anyOpen();
        toggle.textContent = open ? 'Collapse all' : 'Expand all';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    var closed = read();
    stops.forEach(function (stop) {
        var key = stop.getAttribute('data-stop-key');
        if (closed[key]) stop.open = false;
        // Fires for user clicks and for the toggle button setting .open.
        stop.addEventListener('toggle', function () {
            var now = read();
            if (stop.open) delete now[key]; else now[key] = true;
            write(now);
            updateToggle();
        });
    });

    if (toggle && stops.length > 1) {
        toggle.hidden = false;
        updateToggle();
        toggle.addEventListener('click', function () {
            var open = !anyOpen();
            stops.forEach(function (stop) { stop.open = open; });
            updateToggle();
        });
    }
})();
