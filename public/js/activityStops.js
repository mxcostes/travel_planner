// Activities page: each stop's cards sit in a <details data-stop-key> that the
// user can fold away. Remember which ones are folded (per trip + stop) so the
// page comes back the way they left it.
(function () {
    'use strict';
    var STORE = 'kosmos:activity-stops-closed';

    function read() {
        try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
    }
    function write(closed) {
        try { localStorage.setItem(STORE, JSON.stringify(closed)); } catch (e) { /* private mode, full */ }
    }

    var closed = read();
    document.querySelectorAll('details[data-stop-key]').forEach(function (stop) {
        var key = stop.getAttribute('data-stop-key');
        if (closed[key]) stop.open = false;
        stop.addEventListener('toggle', function () {
            var now = read();
            if (stop.open) delete now[key]; else now[key] = true;
            write(now);
        });
    });
})();
