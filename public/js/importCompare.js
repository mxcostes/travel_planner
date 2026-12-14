// Import review pages: the "already saved?" comparison
// (views/partials/booking_duplicates.ejs) and the per-item keep/update/skip
// choices (views/partials/import_item_choice.ejs).
(function () {
    // "Keep saved" on a compared row swaps that form field between the saved
    // value and this document's value.
    document.querySelectorAll('[data-use-saved]').forEach(function (button) {
        button.addEventListener('click', function () {
            var field = document.getElementById(button.dataset.useSaved);
            if (!field) return;
            var keepingSaved = button.dataset.state !== 'saved';
            field.value = keepingSaved ? button.dataset.saved : button.dataset.incoming;
            button.dataset.state = keepingSaved ? 'saved' : 'incoming';
            button.textContent = keepingSaved ? 'Use new' : 'Keep saved';
            var row = button.closest('tr');
            if (row) row.classList.toggle('table-warning', !keepingSaved);
            field.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    // Email import: keeping a new version of a saved booking puts it on that
    // booking's trip, so pick the trip to match.
    var tripChoice = document.getElementById('trip_choice');
    function syncTrip() {
        var picked = document.querySelector('input[name="replace_booking_id"]:checked');
        if (!tripChoice || !picked || !picked.value || !picked.dataset.tripId) return;
        tripChoice.value = picked.dataset.tripId;
        tripChoice.dispatchEvent(new Event('change'));
    }
    document.querySelectorAll('input[name="replace_booking_id"]').forEach(function (radio) {
        radio.addEventListener('change', syncTrip);
    });
    syncTrip();

    // Itinerary/expense items: grey out the fields of an item being skipped.
    document.querySelectorAll('[data-item-choice]').forEach(function (group) {
        var card = group.closest('.card');
        function sync() {
            var picked = group.querySelector('input:checked');
            var skipping = picked && picked.value === 'skip';
            if (card) card.classList.toggle('opacity-50', !!skipping);
        }
        group.addEventListener('change', sync);
        sync();
    });
})();
