// Google Places suggestions for every <input data-places-autocomplete> on the
// page. Needs the Maps JS API (with libraries=places) loaded before the page
// finishes loading; without it (no key, blocked) the fields stay plain text.
(function () {
    function init() {
        if (!window.google || !google.maps || !google.maps.places) {
            console.error('Google Places API is not loaded.');
            return;
        }
        document.querySelectorAll('input[data-places-autocomplete]').forEach(function (input) {
            new google.maps.places.Autocomplete(input);
        });
    }

    if (document.readyState === 'complete') {
        init();
    } else {
        window.addEventListener('load', init);
    }
})();
