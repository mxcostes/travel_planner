// Google Places suggestions for every <input data-places-autocomplete> on the
// page. Needs the Maps JS API (with libraries=places) loaded before the page
// finishes loading; without it (no key, blocked) the fields stay plain text.
(function () {
    // <input data-place-coords>: also fill the form's location_lat /
    // location_lng / location_place_id fields with the picked place (for the
    // day map), and empty them once the text is typed over.
    function keepCoords(input, autocomplete) {
        var form = input.form;
        if (!form) return;
        var fields = {
            lat: form.querySelector('input[name="location_lat"]'),
            lng: form.querySelector('input[name="location_lng"]'),
            placeId: form.querySelector('input[name="location_place_id"]')
        };
        if (!fields.lat || !fields.lng) return;
        function set(lat, lng, placeId) {
            fields.lat.value = lat;
            fields.lng.value = lng;
            if (fields.placeId) fields.placeId.value = placeId;
        }
        autocomplete.setFields(['place_id', 'geometry', 'name', 'formatted_address']);
        autocomplete.addListener('place_changed', function () {
            var place = autocomplete.getPlace() || {};
            var at = place.geometry && place.geometry.location;
            if (at) set(at.lat(), at.lng(), place.place_id || '');
            else set('', '', '');
        });
        input.addEventListener('input', function () { set('', '', ''); });
    }

    function init() {
        if (!window.google || !google.maps || !google.maps.places) {
            console.error('Google Places API is not loaded.');
            return;
        }
        document.querySelectorAll('input[data-places-autocomplete]').forEach(function (input) {
            var autocomplete = new google.maps.places.Autocomplete(input);
            if (input.hasAttribute('data-place-coords')) keepCoords(input, autocomplete);
        });
    }

    if (document.readyState === 'complete') {
        init();
    } else {
        window.addEventListener('load', init);
    }
})();
