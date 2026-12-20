// Add/edit trip forms: the "Unscheduled (no dates yet)" checkbox hides the
// start/end dates (and stops requiring them) and shows an optional trip
// length in days instead. Unticked, the form is the usual dated one.
(function () {
    document.querySelectorAll('[data-trip-dates]').forEach(function (root) {
        var toggle = root.querySelector('[data-unscheduled-toggle]');
        var datesGroup = root.querySelector('[data-dates-group]');
        var lengthGroup = root.querySelector('[data-length-group]');
        if (!toggle || !datesGroup || !lengthGroup) return;
        var dateInputs = datesGroup.querySelectorAll('input[type="date"]');
        var lengthInput = lengthGroup.querySelector('input');

        function sync() {
            var unscheduled = toggle.checked;
            datesGroup.classList.toggle('d-none', unscheduled);
            lengthGroup.classList.toggle('d-none', !unscheduled);
            // Disabled too: a hidden date that doesn't fit would block the form.
            dateInputs.forEach(function (input) { input.required = !unscheduled; input.disabled = unscheduled; });
            if (lengthInput) lengthInput.disabled = !unscheduled;
        }

        // Picking a start date for a trip that already has a length fills in
        // the end date to match, if there isn't one yet.
        var start = datesGroup.querySelector('input[name="start_date"]');
        var end = datesGroup.querySelector('input[name="end_date"]');
        if (start && end) {
            // The end date's calendar starts from the start date, so a trip
            // can't be sent in ending before it begins.
            var limitEnd = function () { end.min = start.value; };
            limitEnd();
            window.addEventListener('pageshow', limitEnd);
            start.addEventListener('change', limitEnd);
            start.addEventListener('change', function () {
                var days = lengthInput ? parseInt(lengthInput.value, 10) : NaN;
                if (end.value !== '' || !start.value || !(days >= 1)) return;
                var d = new Date(start.value + 'T00:00:00Z');
                d.setUTCDate(d.getUTCDate() + days - 1);
                end.value = d.toISOString().slice(0, 10);
            });
        }

        toggle.addEventListener('change', sync);
        sync();
        // Back/forward restores the checkbox after this runs, without a change event.
        window.addEventListener('pageshow', sync);
    });
})();
