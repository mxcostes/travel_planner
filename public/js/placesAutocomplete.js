// Google Places suggestions for every <input data-places-autocomplete> on the
// page. Needs the Maps JS API (with libraries=places) loaded before the page
// finishes loading; without it (no key, blocked) the fields stay plain text.
(function () {
    // <input data-place-coords>: also fill the form's location_lat /
    // location_lng / location_place_id fields with the picked place (for the
    // day map), and empty them once the text is typed over. A form with many
    // locations (the import review pages) names each one's fields with a
    // prefix: data-place-coords="itinerary[3]" fills itinerary[3][location_lat]...
    function keepCoords(input, autocomplete) {
        var form = input.form;
        if (!form) return;
        var prefix = input.getAttribute('data-place-coords');
        var field = function (name) {
            var full = prefix ? prefix + '[' + name + ']' : name;
            return form.querySelector('input[name="' + full.replace(/(["\\])/g, '\\$1') + '"]');
        };
        var fields = { lat: field('location_lat'), lng: field('location_lng'), placeId: field('location_place_id') };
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

    var inputs = Array.prototype.slice.call(document.querySelectorAll('input[data-places-autocomplete]'));

    // Google's widget misbehaves when it rejects the API key: it disables
    // the field (a disabled field isn't submitted, so the location would be
    // lost) and can overwrite the text with "undefined". Remember the last
    // real text and put the field back as a plain text box.
    var junk = function (value) { return !value || /^(undefined|null)$/i.test(value.trim()); };
    function restore(input) {
        input.disabled = false;
        input.classList.remove('gm-err-autocomplete');
        input.style.backgroundImage = 'none';
        if (input.dataset.placeholder !== undefined) input.placeholder = input.dataset.placeholder;
        if (junk(input.value) && input.dataset.typed) input.value = input.dataset.typed;
    }
    inputs.forEach(function (input) {
        input.dataset.placeholder = input.placeholder;
        if (!junk(input.value)) input.dataset.typed = input.value;
        input.addEventListener('input', function () {
            if (!junk(input.value)) input.dataset.typed = input.value;
        });
        // Enter while suggestions are open picks one; it shouldn't also send
        // the form (on a review page, that saves everything at once).
        input.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter') return;
            var open = Array.prototype.some.call(document.querySelectorAll('.pac-container'), function (c) {
                return c.offsetParent !== null && c.querySelector('.pac-item');
            });
            if (open) e.preventDefault();
        });
        if (input.form && !input.form.dataset.placesGuard) {
            input.form.dataset.placesGuard = '1';
            input.form.addEventListener('submit', function () {
                inputs.forEach(function (i) { if (i.form === input.form) restore(i); });
            });
        }
    });
    var previousAuthFailure = window.gm_authFailure;
    window.gm_authFailure = function () {
        if (previousAuthFailure) previousAuthFailure();
        setTimeout(function () { inputs.forEach(restore); }, 0);
    };

    function init() {
        if (!window.google || !google.maps || !google.maps.places) {
            console.error('Google Places API is not loaded.');
            return;
        }
        inputs.forEach(function (input) {
            var autocomplete = new google.maps.places.Autocomplete(input);
            if (input.hasAttribute('data-place-coords')) keepCoords(input, autocomplete);
            // <input data-place-address>: a picked place fills in its full address.
            else if (input.hasAttribute('data-place-address')) {
                autocomplete.setFields(['formatted_address']);
                autocomplete.addListener('place_changed', function () {
                    var address = (autocomplete.getPlace() || {}).formatted_address;
                    if (address) input.value = input.dataset.typed = address;
                });
            }
        });
    }

    if (document.readyState === 'complete') {
        init();
    } else {
        window.addEventListener('load', init);
    }
})();
