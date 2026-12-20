// Activities page: each place's cards sit in a <details data-stop-key>.
// Remember which are open (per trip + place) so the page comes back the way
// it was left; one never touched keeps how the page drew it. A
// [data-stops-toggle] button closes them all while any is open, else opens them.
(function () {
    'use strict';
    var STORE = 'kosmos:activity-stops-open';

    function read() {
        try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
    }
    function write(state) {
        try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode, full */ }
    }

    var stops = Array.prototype.slice.call(document.querySelectorAll('details[data-stop-key]'));
    var toggle = document.querySelector('[data-stops-toggle]');

    function anyOpen() {
        return stops.some(function (stop) { return stop.open; });
    }
    function updateToggle() {
        if (!toggle) return;
        var open = anyOpen();
        toggle.textContent = open ? 'Close all' : 'Open all';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    var saved = read();
    stops.forEach(function (stop) {
        var key = stop.getAttribute('data-stop-key');
        if (key in saved) stop.open = saved[key];
        // Fires for user clicks and for the toggle button setting .open.
        stop.addEventListener('toggle', function () {
            var now = read();
            now[key] = stop.open;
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
