// Itinerary page: the stop form's "until" date, selecting activities to move
// or delete, showing the list or the map, and the Add menu.
(function () {
    // Picking a leave date (or leave day, on an unscheduled trip) means the
    // stop lasts "until" then.
    var leaveDate = document.querySelector('input[name="leave_date"], select[name="leave_day"]');
    var scopeUntil = document.getElementById('scope_until');
    if (leaveDate && scopeUntil) {
        leaveDate.addEventListener('focus', function () { scopeUntil.checked = true; });
        leaveDate.addEventListener('change', function () { scopeUntil.checked = true; });
    }

    // Move to another day, or delete: the bar shows once an activity is ticked.
    // "Select all" ticks the whole day and Move waits for a day. Deleting can
    // be undone from the note it leaves.
    var moveForm = document.getElementById('move-activities-form');
    if (moveForm) {
        var selectAll = document.getElementById('move-select-all');
        var moveCount = document.getElementById('move-count');
        var moveTo = document.getElementById('move-to');
        var moveSubmit = document.getElementById('move-submit');
        var checks = function () {
            return Array.prototype.slice.call(document.querySelectorAll('.move-check'));
        };
        var refreshMove = function () {
            var all = checks();
            var picked = all.filter(function (c) { return c.checked; }).length;
            moveForm.hidden = picked === 0;
            selectAll.checked = picked > 0 && picked === all.length;
            selectAll.indeterminate = picked > 0 && picked < all.length;
            moveCount.textContent = picked + ' selected';
            moveSubmit.disabled = !moveTo.value;
        };
        selectAll.addEventListener('change', function () {
            checks().forEach(function (c) { c.checked = selectAll.checked; });
            refreshMove();
        });
        document.addEventListener('change', function (e) {
            if (e.target.classList && e.target.classList.contains('move-check')) refreshMove();
        });
        moveTo.addEventListener('change', refreshMove);
        refreshMove();
    }

    var lodgingTrips = document.getElementById('lodging-trips');
    if (lodgingTrips) {
        lodgingTrips.addEventListener('change', function () { lodgingTrips.form.submit(); });
    }

    // List or map: both on a wide screen, where the map can be hidden; one at
    // a time on a phone. The map itself is public/js/dayMap.js.
    var panel = document.getElementById('day-map-panel');
    var columns = document.getElementById('day-columns');
    var toggleLabel = document.querySelector('#day-map-toggle [data-label]');
    var showButtons = Array.prototype.slice.call(document.querySelectorAll('[data-day-show]'));

    function mapShown(shown) {
        columns.classList.toggle('show-map', shown);
        toggleLabel.textContent = shown ? 'Hide map' : 'Show map';
        showButtons.forEach(function (b) {
            var on = (b.getAttribute('data-day-show') === 'map') === shown;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }
    function setMap(shown) {
        var collapse = bootstrap.Collapse.getOrCreateInstance(panel, { toggle: false });
        if (shown) collapse.show(); else collapse.hide();
    }
    panel.addEventListener('show.bs.collapse', function () { mapShown(true); });
    panel.addEventListener('hide.bs.collapse', function () { mapShown(false); });
    panel.addEventListener('daymap:list', function () { mapShown(false); setMap(false); });
    showButtons.forEach(function (b) {
        b.addEventListener('click', function () { setMap(b.getAttribute('data-day-show') === 'map'); });
    });
    // dayMap.js, which runs next, may open the map straight away.
    document.addEventListener('DOMContentLoaded', function () { mapShown(panel.classList.contains('show')); });

    // Add > Find a place nearby: the Explore search under the map.
    var explore = document.querySelector('[data-day-explore]');
    if (explore) {
        explore.addEventListener('click', function () {
            var go = function () {
                document.getElementById('day-explore').scrollIntoView({ block: 'center', behavior: 'smooth' });
                document.getElementById('day-explore-keyword').focus({ preventScroll: true });
            };
            if (panel.classList.contains('show')) return go();
            panel.addEventListener('shown.bs.collapse', go, { once: true });
            setMap(true);
        });
    }

    // Add activity: start typing the name straight away. ?add=1 (from an empty
    // day on the whole-trip page) opens it.
    var addModal = document.getElementById('add-activity-modal');
    if (addModal) {
        addModal.addEventListener('shown.bs.modal', function () { document.getElementById('add-activity-name').focus(); });
        if (new URLSearchParams(location.search).get('add') === '1') {
            var url = new URL(location.href);
            url.searchParams.delete('add');
            history.replaceState(null, '', url); // a reload shouldn't open it again
            bootstrap.Modal.getOrCreateInstance(addModal).show();
        }
    }
})();
