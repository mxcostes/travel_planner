// Email import review: a summary that follows the fields behind Edit, the
// new-trip fields, and a Save button that says where the booking goes. Which
// saved booking it replaces is importCompare.js's radios.
(function () {
    var form = document.getElementById('importConfirmForm');
    var choice = document.getElementById('trip_choice');
    var tripSection = form.querySelector('[data-trip-section]');
    var newTrip = document.getElementById('newTripFields');
    var newTripName = document.getElementById('new_trip_name');
    var save = form.querySelector('[data-save]');
    var value = function (id) { return document.getElementById(id).value.trim(); };

    function dateText(ymd) {
        var text = window.ReviewForm.dateText(ymd);
        return text && text + ', ' + ymd.slice(0, 4);
    }

    function summarise() {
        var show = function (name, parts, between) {
            form.querySelector('[data-show="' + name + '"]').textContent = parts.filter(Boolean).join(between);
        };
        var start = value('start_date'), end = value('end_date'), code = value('confirmation_number');
        show('name', [value('vendor_name') || 'No name']);
        show('when', [value('accommodation_type'), [dateText(start), end !== start && dateText(end)].filter(Boolean).join(' to ')], ' · ');
        show('where', value('location') ? [value('location')] : [value('start_location'), value('end_location')], ' to ');
        show('code', [code && 'Confirmation ' + code]);
    }

    function refreshTrip() {
        var picked = form.querySelector('input[name="replace_booking_id"]:checked');
        var replacing = Boolean(picked && picked.value);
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
    form.addEventListener('change', function () { summarise(); refreshTrip(); });
    choice.addEventListener('change', function () {
        document.getElementById('trip-note').textContent = ''; // it was about the first pick
        refreshTrip();
        if (choice.value === 'new' && document.activeElement === choice) newTripName.focus();
    });
    window.ReviewForm.openFoldsOnError(form);

    // Coming back with the Back button, the browser restores what was typed.
    window.addEventListener('pageshow', function () { summarise(); refreshTrip(); });
    refreshTrip();
})();
