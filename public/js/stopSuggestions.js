// Edit trip page: "Start in X on day 1?" / "End in Y on the last day?" stop
// suggestions ([data-stop-suggestion]). "No thanks" hides one for good on this
// browser; the key includes the place, so changing the trip's start or end
// location brings a new suggestion back.
(function () {
    'use strict';
    var STORE = 'kosmos:stop-suggestions-dismissed';

    function read() {
        try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
    }

    var dismissed = read();
    document.querySelectorAll('[data-stop-suggestion]').forEach(function (box) {
        var key = box.getAttribute('data-stop-suggestion');
        if (dismissed[key]) { box.remove(); return; }
        var button = box.querySelector('[data-dismiss-suggestion]');
        if (!button) return;
        button.hidden = false;
        button.addEventListener('click', function () {
            var now = read();
            now[key] = true;
            try { localStorage.setItem(STORE, JSON.stringify(now)); } catch (e) { /* private mode, full */ }
            box.remove();
        });
    });
})();
