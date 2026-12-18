// Itinerary page: Explore, under the day map (public/js/dayMap.js). A category
// chip or a search looks for places in the map's current view (Places Nearby
// Search), shows them as amber pins and as cards, and lets an editor add one
// to this day at a chosen time. Adding posts the ordinary add-activity form,
// with the place's coordinates, so the duplicate check and the redirect back
// to this day work as they do from the form; the map then shows it numbered.
// Nothing is searched until a chip or the search button is used.
(function () {
    var panel = document.getElementById('day-map-panel');
    var root = document.getElementById('day-explore');
    if (!panel || !root) return;

    var statusEl = document.getElementById('day-explore-status');
    var resultsEl = document.getElementById('day-explore-results');
    var keywordEl = document.getElementById('day-explore-keyword');
    var searchForm = document.getElementById('day-explore-search');
    var chips = Array.prototype.slice.call(root.querySelectorAll('[data-explore]'));

    var tripId = panel.getAttribute('data-trip-id');
    var canEdit = panel.getAttribute('data-can-edit') === '1';
    var dayDate = panel.getAttribute('data-date') || '';
    var dayNumber = panel.getAttribute('data-day') || '';

    var MIN_ZOOM = 11;
    var MIN_RADIUS = 300;
    var MAX_RADIUS = 20000;
    var FOOD_TYPES = ['restaurant', 'cafe', 'bar', 'bakery', 'food', 'meal_takeaway', 'night_club'];
    // How long a new item is booked for, by what it is.
    var DURATIONS = { restaurant: '01:30:00', cafe: '00:45:00', bakery: '00:30:00', bar: '01:30:00', museum: '02:00:00', park: '01:00:00' };

    var dayMap = null;     // { map, stops } from dayMap.js
    var markers = [];
    var info = null;
    var activeType = null;
    var searchRun = 0;

    function setStatus(text) { statusEl.textContent = text; }

    function whenMapReady(fn) {
        if (panel.dayMap) return fn(panel.dayMap);
        panel.addEventListener('daymap:ready', function (e) { fn(e.detail); }, { once: true });
    }
    whenMapReady(function (dm) { dayMap = dm; });

    // ---- Geometry ---------------------------------------------------------

    function metresBetween(a, b) {
        var R = 6371000;
        var toRad = Math.PI / 180;
        var dLat = (b.lat - a.lat) * toRad;
        var dLng = (b.lng - a.lng) * toRad;
        var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * R * Math.asin(Math.sqrt(h));
    }

    function plain(latLng) { return { lat: latLng.lat(), lng: latLng.lng() }; }

    function distanceText(m) {
        return m < 950 ? (Math.round(m / 50) * 50 || 50) + ' m' : (m / 1000).toFixed(m < 9500 ? 1 : 0) + ' km';
    }

    // "600 m from 2 · Lunch": the nearest stop already on the day.
    function nearestStop(point) {
        var best = null;
        (dayMap.stops || []).forEach(function (stop, i) {
            if (stop.lat == null || stop.lng == null) return;
            var d = metresBetween(point, { lat: Number(stop.lat), lng: Number(stop.lng) });
            if (!best || d < best.d) best = { d: d, stop: stop };
        });
        return best;
    }

    // ---- Times ------------------------------------------------------------

    // An hour after the day's last timed item, on the quarter hour; 10:00 on
    // an empty day. The editor can change it before adding.
    function suggestedTime() {
        var latest = null;
        (dayMap.stops || []).forEach(function (s) { if (s.time && (!latest || s.time > latest)) latest = s.time; });
        if (!latest) return '10:00';
        var parts = latest.split(':');
        var mins = Math.ceil((Number(parts[0]) * 60 + Number(parts[1]) + 60) / 15) * 15;
        mins = Math.min(mins, 23 * 60);
        return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
    }

    function isFood(place) {
        return (place.types || []).some(function (t) { return FOOD_TYPES.indexOf(t) !== -1; });
    }

    function durationFor(place) {
        var types = [activeType].concat(place.types || []);
        for (var i = 0; i < types.length; i++) {
            if (types[i] && DURATIONS[types[i]]) return DURATIONS[types[i]];
        }
        return '01:00:00';
    }

    // ---- Adding -----------------------------------------------------------

    function addToDay(place, time) {
        var at = plain(place.geometry.location);
        var fields = {
            activity_type: isFood(place) ? 'Food' : 'Activity',
            activity_name: place.name,
            start_time: time,
            duration: durationFor(place),
            location: place.vicinity ? place.name + ', ' + place.vicinity : place.name,
            location_lat: at.lat,
            location_lng: at.lng,
            location_place_id: place.place_id || '',
            details: ''
        };
        if (dayNumber) fields.day_number = dayNumber;
        else fields.activity_date = dayDate;

        var form = document.createElement('form');
        form.method = 'POST';
        form.action = '/trips/' + encodeURIComponent(tripId) + '/itinerary/add';
        form.className = 'd-none';
        Object.keys(fields).forEach(function (name) {
            var input = document.createElement('input');
            input.type = 'hidden';
            input.name = name;
            input.value = String(fields[name]);
            form.appendChild(input);
        });
        document.body.appendChild(form);
        // requestSubmit fires the submit event, so keepPlace.js keeps the scroll position.
        if (form.requestSubmit) form.requestSubmit(); else form.submit();
    }

    // ---- Results ----------------------------------------------------------

    function clearResults() {
        markers.forEach(function (m) { m.setMap(null); });
        markers = [];
        resultsEl.innerHTML = '';
        if (info) info.close();
    }

    function activate(card, marker, place) {
        resultsEl.querySelectorAll('.is-active').forEach(function (el) { el.classList.remove('is-active'); });
        card.classList.add('is-active');
        card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        if (!info) info = new google.maps.InfoWindow();
        var title = document.createElement('strong');
        title.textContent = place.name;
        info.setContent(title);
        info.open({ map: dayMap.map, anchor: marker });
    }

    function onDay(place) {
        return (dayMap.stops || []).some(function (s) { return s.placeId && s.placeId === place.place_id; });
    }

    function mapsLink(place) {
        return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place.name) +
            (place.place_id ? '&query_place_id=' + encodeURIComponent(place.place_id) : '');
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function card(place, marker) {
        var item = el('div', 'list-group-item day-explore-result d-flex gap-2 align-items-start');

        var photo = place.photos && place.photos[0];
        if (photo && photo.getUrl) {
            var img = el('img', 'day-explore-thumb');
            img.alt = '';
            img.loading = 'lazy';
            img.src = photo.getUrl({ maxWidth: 112, maxHeight: 112 });
            item.appendChild(img);
        } else {
            item.appendChild(el('div', 'day-explore-thumb'));
        }

        var body = el('div', 'flex-grow-1 small');
        var name = el('button', 'btn btn-link p-0 fw-semibold text-start text-decoration-none', place.name);
        name.type = 'button';
        name.addEventListener('click', function () { activate(item, marker, place); dayMap.map.panTo(place.geometry.location); });
        body.appendChild(name);

        var facts = [];
        if (typeof place.rating === 'number') {
            facts.push('★ ' + place.rating.toFixed(1) + (place.user_ratings_total ? ' (' + place.user_ratings_total.toLocaleString() + ')' : ''));
        }
        if (typeof place.price_level === 'number' && place.price_level > 0) facts.push('$'.repeat(place.price_level));
        var near = !onDay(place) && nearestStop(plain(place.geometry.location));
        if (near) facts.push(distanceText(near.d) + ' from ' + near.stop.name);
        if (facts.length) body.appendChild(el('div', 'text-muted', facts.join(' · ')));
        if (place.vicinity) body.appendChild(el('div', 'text-muted text-truncate', place.vicinity));

        var actions = el('div', 'd-flex flex-wrap gap-1 align-items-center mt-1');
        var link = el('a', 'btn btn-sm btn-outline-secondary py-0', 'Google Maps');
        link.href = mapsLink(place);
        link.target = '_blank';
        link.rel = 'noopener';
        actions.appendChild(link);

        if (onDay(place)) {
            actions.appendChild(el('span', 'badge text-bg-success', 'On your day'));
        } else if (canEdit) {
            var addBtn = el('button', 'btn btn-sm btn-primary py-0', '+ Add to day');
            addBtn.type = 'button';
            var picker = el('span', 'd-none align-items-center gap-1');
            var time = el('input', 'form-control form-control-sm py-0');
            time.type = 'time';
            time.style.width = '7.5rem';
            time.setAttribute('aria-label', 'Start time for ' + place.name);
            time.required = true;
            var confirm = el('button', 'btn btn-sm btn-success py-0', 'Add');
            confirm.type = 'button';
            picker.appendChild(time);
            picker.appendChild(confirm);

            addBtn.addEventListener('click', function () {
                time.value = suggestedTime();
                addBtn.classList.add('d-none');
                picker.classList.remove('d-none');
                picker.classList.add('d-inline-flex');
                time.focus();
            });
            confirm.addEventListener('click', function () {
                if (!time.value) { time.focus(); return; }
                confirm.disabled = true;
                confirm.textContent = 'Adding…';
                addToDay(place, time.value);
            });
            time.addEventListener('keydown', function (e) {
                if (e.key === 'Enter') { e.preventDefault(); confirm.click(); }
            });
            actions.appendChild(addBtn);
            actions.appendChild(picker);
        }
        body.appendChild(actions);
        item.appendChild(body);
        return item;
    }

    function show(places) {
        clearResults();
        places.forEach(function (place) {
            var marker = new google.maps.Marker({
                map: dayMap.map,
                position: place.geometry.location,
                title: place.name,
                zIndex: 1,
                icon: {
                    path: google.maps.SymbolPath.CIRCLE,
                    scale: 7,
                    fillColor: '#f59f00',
                    fillOpacity: 0.95,
                    strokeColor: '#ffffff',
                    strokeWeight: 2
                }
            });
            var c = card(place, marker);
            marker.addListener('click', function () { activate(c, marker, place); });
            markers.push(marker);
            resultsEl.appendChild(c);
        });
    }

    // ---- Searching --------------------------------------------------------

    function search() {
        if (!dayMap || !dayMap.map || !(window.google && google.maps && google.maps.places)) {
            setStatus('Explore needs the map, which isn\'t available.');
            return;
        }
        var keyword = keywordEl.value.trim();
        if (!activeType && !keyword) {
            clearResults();
            setStatus('Pick a category or type what you\'re looking for.');
            return;
        }
        var map = dayMap.map;
        var bounds = map.getBounds();
        if (!bounds || map.getZoom() < MIN_ZOOM) {
            setStatus('Zoom in on a town or neighbourhood to explore it.');
            return;
        }
        var center = plain(map.getCenter());
        var radius = Math.round(Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, metresBetween(center, plain(bounds.getNorthEast())))));

        var request = { location: center, radius: radius };
        if (activeType) request.type = activeType;
        if (keyword) request.keyword = keyword;

        var run = ++searchRun;
        setStatus('Searching…');
        new google.maps.places.PlacesService(map).nearbySearch(request, function (results, status) {
            if (run !== searchRun) return;
            var S = google.maps.places.PlacesServiceStatus;
            if (status === S.ZERO_RESULTS) {
                clearResults();
                setStatus('Nothing found here. Try moving the map or another search.');
                return;
            }
            if (status !== S.OK || !results) {
                clearResults();
                setStatus(status === S.REQUEST_DENIED
                    ? 'Explore is unavailable: Places search is not enabled for this site\'s key.'
                    : 'The search didn\'t work. Try again in a moment.');
                return;
            }
            var places = results.filter(function (p) {
                return p.geometry && p.geometry.location && p.business_status !== 'CLOSED_PERMANENTLY';
            });
            show(places);
            setStatus(places.length + (places.length === 1 ? ' place' : ' places') + ' in this view' +
                (canEdit ? '. Add one to put it on your day.' : '.'));
        });
    }

    chips.forEach(function (chip) {
        chip.addEventListener('click', function () {
            var type = chip.getAttribute('data-explore');
            activeType = activeType === type ? null : type;
            chips.forEach(function (c) {
                var on = c.getAttribute('data-explore') === activeType;
                c.classList.toggle('active', on);
                c.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            if (!activeType && !keywordEl.value.trim()) {
                clearResults();
                setStatus('');
                return;
            }
            search();
        });
    });

    searchForm.addEventListener('submit', function (e) {
        e.preventDefault();
        search();
    });
})();
