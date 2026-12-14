// Edit trip: Places suggestions on the start/end fields, and submit the full
// address of a picked suggestion rather than what was typed.
(function () {
    function init() {
        if (!window.google || !google.maps || !google.maps.places) return;
        ['start', 'end'].forEach(function (which) {
            var autocomplete = new google.maps.places.Autocomplete(document.getElementById(which + '_location'));
            autocomplete.addListener('place_changed', function () {
                var place = autocomplete.getPlace();
                if (place.formatted_address) {
                    document.getElementById(which + '_location_hidden').value = place.formatted_address;
                }
            });
        });
    }

    if (document.readyState === 'complete') init();
    else window.addEventListener('load', init);

    document.getElementById('edit-trip-form').addEventListener('submit', function () {
        ['start', 'end'].forEach(function (which) {
            var hidden = document.getElementById(which + '_location_hidden').value;
            if (hidden) document.getElementById(which + '_location').value = hidden;
        });
    });
})();
