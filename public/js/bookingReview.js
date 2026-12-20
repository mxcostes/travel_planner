// Reviewing a booking read from a document or a forwarded email: a summary
// that follows the fields behind Edit (views/partials/booking_summary.ejs) and
// a Save button that says what it does. The email page also picks the trip.
// Which saved booking it replaces is importCompare.js's radios.
(function () {
    var form = document.getElementById('booking-review-form');
    var choice = document.getElementById('trip_choice');
    var tripSection = form.querySelector('[data-trip-section]');
    var newTrip = document.getElementById('newTripFields');
    var newTripName = document.getElementById('new_trip_name');
    var save = form.querySelector('[data-save]');
    var discard = form.querySelector('[data-discard]');
    var value = function (id) { return document.getElementById(id).value.trim(); };

    function dateText(ymd) {
        var text = window.ReviewForm.dateText(ymd);
        return text && text + ', ' + ymd.slice(0, 4);
    }

    function clock(time) {
        var m = /^(\d\d):(\d\d)/.exec(time);
        return m && (m[1] % 12 || 12) + ':' + m[2] + (m[1] < 12 ? ' AM' : ' PM');
    }

    function summarise() {
        var show = function (name, parts, between) {
            form.querySelector('[data-show="' + name + '"]').textContent = parts.filter(Boolean).join(between);
        };
        var start = value('start_date'), end = value('end_date'), code = value('confirmation_number');
        show('name', [value('vendor_name') || 'No name']);
        show('when', [value('accommodation_type'), [dateText(start), end !== start && dateText(end)].filter(Boolean).join(' to ')], ' · ');
        var names = { Transportation: ['Departs ', 'Arrives '], Lodging: ['Check-in ', 'Check-out '] }[value('accommodation_type')] || ['Starts ', 'Ends '];
        var leaves = clock(value('start_time')), arrives = clock(value('end_time'));
        show('times', [value('travel_number'), leaves && names[0] + leaves, arrives && names[1] + arrives], ' · ');
        show('notes', [value('notes')]);
        show('where', value('location') ? [value('location')] : [value('start_location'), value('end_location')], ' to ');
        show('code', [code && 'Confirmation ' + code]);

        var tripStart = form.getAttribute('data-trip-start'), tripEnd = form.getAttribute('data-trip-end');
        var outside = form.querySelector('[data-outside-trip]');
        outside.hidden = !start || !tripStart || !tripEnd || (start <= tripEnd && (end || start) >= tripStart);
        outside.textContent = 'Outside the trip, which is ' + dateText(tripStart || '') + ' to ' + dateText(tripEnd || '') + '. Check the dates.';
    }

    function refreshSave() {
        var picked = form.querySelector('input[name="replace_booking_id"]:checked');
        var replacing = Boolean(picked && picked.value);
        // Discard is the main button only while the saved booking has it all already.
        if (discard.hasAttribute('data-nothing-new')) {
            [[save, 'btn-outline-primary', !replacing], [discard, 'btn-outline-secondary', replacing]].forEach(function (b) {
                b[0].classList.toggle('btn-primary', b[2]);
                b[0].classList.toggle(b[1], !b[2]);
            });
        }
        if (!choice) {
            save.textContent = replacing ? 'Update the saved booking' : 'Save booking';
            return;
        }
        var isNew = !replacing && choice.value === 'new';
        tripSection.hidden = replacing;
        choice.required = !replacing;
        newTrip.hidden = !isNew;
        newTripName.required = isNew;
        save.textContent = replacing ? 'Update the saved booking'
            : isNew ? 'Create trip and save booking'
            : choice.value ? 'Save to ' + choice.options[choice.selectedIndex].text : 'Save booking';
    }

    form.addEventListener('input', summarise);
    form.addEventListener('change', function () { summarise(); refreshSave(); });
    if (choice) choice.addEventListener('change', function () {
        document.getElementById('trip-note').textContent = ''; // it was about the first pick
        refreshSave();
        if (choice.value === 'new' && document.activeElement === choice) newTripName.focus();
    });
    window.ReviewForm.openFoldsOnError(form);

    // Coming back with the Back button, the browser restores what was typed.
    window.addEventListener('pageshow', function () { summarise(); refreshSave(); });
    summarise();
    refreshSave();
})();
