// Activities page "somewhere else?" search: shows Viator cards for the place
// typed (falling back to the partner search link), with Places city
// suggestions. Settings come from data- attributes on the form.
(function () {
    var form = document.getElementById('activity-search');
    if (!form) return;
    var tripId = form.getAttribute('data-trip-id');
    var linkTemplate = form.getAttribute('data-link-template') || '';
    var results = document.getElementById('activity-search-results');
    var button = form.querySelector('button');

    function openLink(dest) {
        if (!linkTemplate) return false;
        window.open(linkTemplate.replace('DESTINATION_TOKEN', encodeURIComponent(dest)), '_blank', 'noopener,noreferrer');
        return true;
    }

    function search() {
        var dest = document.getElementById('activity-destination').value.trim();
        if (!dest) return;

        // No cards: keep the old behaviour of opening the partner search.
        if (!window.KosmosActivityCards) { openLink(dest); return; }

        results.hidden = false;
        results.replaceChildren();
        var current = window.KosmosActivityCards.currentFilter();
        var top = document.createElement('div');
        top.className = 'd-flex justify-content-between align-items-start gap-2 mb-2';
        var heading = document.createElement('h3');
        heading.className = 'h6 mb-0';
        heading.textContent = (current.label ? current.label + ' in ' : 'Things to do in ') + dest;
        var close = document.createElement('button');
        close.type = 'button';
        close.className = 'btn-close';
        close.setAttribute('aria-label', 'Close search results');
        close.addEventListener('click', function () { results.hidden = true; });
        top.append(heading, close);
        var box = document.createElement('div');
        box.setAttribute('data-trip-id', tripId);
        box.setAttribute('data-destination', dest);
        box.setAttribute('data-count', '6');
        box.setAttribute('data-layout', 'grid');
        box.textContent = 'Loading activities...';
        results.append(top, box);
        button.disabled = true;

        window.KosmosActivityCards.load(box).then(function (ok) {
            button.disabled = false;
            if (ok) return;
            box.textContent = '';
            if (linkTemplate) {
                var a = document.createElement('a');
                a.href = linkTemplate.replace('DESTINATION_TOKEN', encodeURIComponent(dest));
                a.target = '_blank';
                a.rel = 'sponsored noopener noreferrer';
                a.className = 'btn btn-primary btn-sm';
                a.textContent = 'Search activities on the partner site';
                box.append("We couldn't find activities for that place here. ", a);
            } else {
                box.textContent = "We couldn't find activities for that place. Try a nearby city.";
            }
        });
    }

    // A new category in the filter chips reruns a search that's on screen.
    document.addEventListener('kosmos:activity-filter', function () {
        if (!results.hidden && document.getElementById('activity-destination').value.trim()) search();
    });

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        search();
    });

    // Google Places city suggestions, as on the other location fields. The
    // Maps script calls this by name (callback=initActivitySearchAutocomplete).
    // Picking one runs the search straight away. Without the Maps script (no
    // key, blocked) it's a plain text box.
    window.initActivitySearchAutocomplete = function () {
        if (!window.google || !google.maps || !google.maps.places) return;
        var input = document.getElementById('activity-destination');
        var autocomplete = new google.maps.places.Autocomplete(input, {
            types: ['(cities)'],
            fields: ['formatted_address', 'name']
        });
        autocomplete.addListener('place_changed', function () {
            var place = autocomplete.getPlace();
            // Enter on typed text (no suggestion picked) also fires this,
            // with only a name; the form's submit handles that one.
            if (!place || !place.formatted_address) return;
            input.value = place.formatted_address;
            search();
        });
        // Enter picks a suggestion instead of also submitting the form.
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && document.querySelector('.pac-container .pac-item-selected')) {
                e.preventDefault();
            }
        });
    };
})();
