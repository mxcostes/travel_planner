// Email-import review: show the new-trip fields when "new trip" is chosen.
(function () {
    var choice = document.getElementById('trip_choice');

    function toggleNewTripFields() {
        document.getElementById('newTripFields').classList.toggle('d-none', choice.value !== 'new');
    }

    choice.addEventListener('change', toggleNewTripFields);

    var useNewTripBtn = document.getElementById('useNewTripBtn');
    if (useNewTripBtn) {
        useNewTripBtn.addEventListener('click', function () {
            choice.value = 'new';
            toggleNewTripFields();
            var alertBox = document.getElementById('noTripMatchAlert');
            if (alertBox) alertBox.classList.add('d-none');
            document.getElementById('new_trip_name').focus();
        });
    }
})();
