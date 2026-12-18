// Itinerary page: activity duration, Places suggestions, drive-time
// estimates and the stop form's "until" date.
(function () {
    // Send the hours/minutes pickers as one HH:MM:SS duration field.
    document.getElementById('add-activity-form').addEventListener('submit', function () {
        var existing = document.getElementById('hidden-duration-input');
        if (existing) existing.remove();

        var hours = document.getElementById('duration_hours').value || 0;
        var minutes = document.getElementById('duration_minutes').value || 0;

        var durationInput = document.createElement('input');
        durationInput.type = 'hidden';
        durationInput.id = 'hidden-duration-input';
        durationInput.name = 'duration';
        durationInput.value = String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0') + ':00';
        this.appendChild(durationInput);
    });

    // Keep the Places dropdown above Bootstrap modals.
    document.addEventListener('focus', function () {
        document.querySelectorAll('.pac-container').forEach(function (container) {
            container.style.zIndex = '1051';
            container.style.position = 'absolute';
        });
    }, true);

    // Picking a leave date (or leave day, on an unscheduled trip) means the
    // stop lasts "until" then.
    var leaveDate = document.querySelector('input[name="leave_date"], select[name="leave_day"]');
    var scopeUntil = document.getElementById('scope_until');
    if (leaveDate && scopeUntil) {
        leaveDate.addEventListener('focus', function () { scopeUntil.checked = true; });
        leaveDate.addEventListener('change', function () { scopeUntil.checked = true; });
    }

    // Move to another day, or delete: "Select all" ticks the whole day, the
    // count says how many are picked, Move waits for at least one and a day,
    // and Delete for at least one (and asks first: it can't be undone).
    var moveForm = document.getElementById('move-activities-form');
    if (moveForm) {
        var selectAll = document.getElementById('move-select-all');
        var moveCount = document.getElementById('move-count');
        var moveTo = document.getElementById('move-to');
        var moveSubmit = document.getElementById('move-submit');
        var deleteSelected = document.getElementById('delete-selected');
        var checks = function () {
            return Array.prototype.slice.call(document.querySelectorAll('.move-check'));
        };
        var refreshMove = function () {
            var all = checks();
            var picked = all.filter(function (c) { return c.checked; }).length;
            selectAll.checked = picked > 0 && picked === all.length;
            selectAll.indeterminate = picked > 0 && picked < all.length;
            moveCount.textContent = picked === 0 ? 'Tick activities to move or delete them'
                : picked === all.length ? 'Whole day selected (' + picked + ')'
                : picked + ' selected';
            moveSubmit.disabled = picked === 0 || !moveTo.value;
            deleteSelected.disabled = picked === 0;
        };
        deleteSelected.addEventListener('click', function (e) {
            var picked = checks().filter(function (c) { return c.checked; }).length;
            var all = picked === checks().length;
            var what = all ? 'all ' + picked + ' activities on this day'
                : picked === 1 ? 'this activity' : picked + ' activities';
            if (!window.confirm('Delete ' + what + '? This can\'t be undone.')) e.preventDefault();
        });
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

    var estimateBtn = document.getElementById('estimateTimeBtn');
    var useEstimateBtn = document.getElementById('useEstimateBtn');
    if (!estimateBtn) return;

    estimateBtn.addEventListener('click', async function () {
        var start = document.getElementById('startEstimate').value;
        var end = document.getElementById('endEstimate').value;
        var modeSelect = document.getElementById('travelModeEstimate');
        var mode = modeSelect ? modeSelect.value : 'driving';
        var modeLabel = mode === 'walking' ? 'Walking' : 'Driving';
        var wrapper = document.getElementById('driveTimeResultWrapper');
        var result = document.getElementById('driveTimeResult');

        wrapper.style.display = 'none';
        if (!start || !end) return alert('Please provide both locations.');

        var response = await fetch('/trips/' + encodeURIComponent(estimateBtn.getAttribute('data-trip-id')) + '/estimate-drive-time', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ start: start, end: end, mode: mode })
        });
        var data = await response.json();

        if (data.duration) {
            result.innerText = 'Estimated ' + modeLabel + ' Time: ' + data.duration;
            useEstimateBtn.dataset.duration = data.duration;
        } else {
            result.innerText = '❌ Unable to calculate ' + modeLabel.toLowerCase() + ' time.';
        }
        wrapper.style.display = 'block';
    });

    useEstimateBtn.addEventListener('click', function () {
        var durationText = this.dataset.duration;
        if (!durationText) return alert('Please estimate time first.');

        var hoursMatch = durationText.match(/(\d+)\s*hour/);
        var minutesMatch = durationText.match(/(\d+)\s*min/);
        document.getElementById('duration_hours').value = hoursMatch ? parseInt(hoursMatch[1], 10) : 0;
        document.getElementById('duration_minutes').value = minutesMatch ? parseInt(minutesMatch[1], 10) : 0;
    });
})();
