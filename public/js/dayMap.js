// Itinerary page: the day map. Pins the day's items that have a location,
// numbered in the day's order (controllers/dayMap.js mapStops) to match the
// numbers in the day's list - click either to find the other - and draws the
// route between them with the time each leg takes, which the list shows too.
// Wide screens open it beside the list unless it was closed; phones load
// nothing until Map is picked. The day's stay, activity and food bookings get
// round pins with an icon, outside the route - except the lodging, when the
// trip's days start and end there (controllers/dayMap.js dayRoute). Items with a location but no saved coordinates are looked up
// with Places once and, for editors, saved back so the next visit skips it.
// Needs the Maps JS API (libraries=places); without it the panel says so.
(function () {
    var panel = document.getElementById('day-map-panel');
    var dataEl = document.getElementById('day-map-data');
    if (!panel || !dataEl) return;

    var OPEN_KEY = 'kosmos.dayMapOpen';
    var MODE_KEY = 'kosmos.dayMapMode';
    var MAX_WAYPOINTS = 25;
    var wide = window.matchMedia('(min-width: 992px)'); // list and map side by side

    var data;
    try { data = JSON.parse(dataEl.textContent) || {}; } catch (e) { data = {}; }
    var stops = Array.isArray(data.stops) ? data.stops : [];
    var bookings = Array.isArray(data.bookings) ? data.bookings : [];
    var dayRoute = Array.isArray(data.route) ? data.route : null; // null: only the activities
    var tripId = panel.getAttribute('data-trip-id');
    var canEdit = panel.getAttribute('data-can-edit') === '1';

    var statusEl = document.getElementById('day-map-status');
    var legsEl = document.getElementById('day-map-legs');
    var mapEl = document.getElementById('day-map');

    var map = null;
    var located = [];       // stops with a position, in day order
    var routeLayer = null;  // DirectionsRenderer(s) or a fallback Polyline
    var routeRun = 0;       // ignores routes that finish after the mode changed

    function setStatus(text) { statusEl.textContent = text; }

    // Google calls this when it rejects the key (e.g. a site not on its
    // referrer list); Places callbacks then never fire, so say so here.
    var authFailed = false;
    var priorAuthFailure = window.gm_authFailure;
    window.gm_authFailure = function () {
        authFailed = true;
        setStatus('Google Maps rejected this site\'s API key, so the map can\'t load.');
        if (typeof priorAuthFailure === 'function') priorAuthFailure();
    };

    function mapsReady() {
        return window.google && google.maps && google.maps.Map && google.maps.places;
    }

    function clearLegs() { legsEl.innerHTML = ''; }

    function addLeg(text, muted) {
        var li = document.createElement('li');
        li.textContent = text;
        if (muted) li.className = 'text-muted';
        legsEl.appendChild(li);
        return li;
    }

    // One leg by transit in Google Maps itself, for when the API has no route:
    // it has none anywhere in Japan, for one, though Google Maps does.
    function transitUrl(from, to) {
        var params = new URLSearchParams({ api: '1', travelmode: 'transit' });
        [['origin', from], ['destination', to]].forEach(function (end) {
            var stop = end[1];
            params.set(end[0], stop.placeId && stop.location ? stop.location : stop.lat + ',' + stop.lng);
            if (stop.placeId) params.set(end[0] + '_place_id', stop.placeId);
        });
        return 'https://www.google.com/maps/dir/?' + params;
    }

    function addTransitLink(from, to) {
        var link = document.createElement('a');
        link.href = transitUrl(from, to);
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'See transit in Google Maps';
        link.setAttribute('aria-label', 'See transit from ' + from.name + ' to ' + to.name + ' in Google Maps');
        addLeg(from.number + ' → ' + to.number + ': ').appendChild(link);
    }

    // "14:30" -> "2:30 PM", like the list.
    function clock(time) {
        var parts = time.split(':');
        var hours = Number(parts[0]);
        return (hours % 12 || 12) + ':' + parts[1] + (hours < 12 ? ' AM' : ' PM');
    }

    function stopLabel(stop) {
        return (stop.time ? clock(stop.time) + ' ' : '') + stop.name;
    }

    // The time to the next stop, under the stop's row in the day's list.
    function clearListLegs() {
        document.querySelectorAll('[data-lodging-time]').forEach(function (cell) { cell.textContent = ''; cell.removeAttribute('title'); });
        document.querySelectorAll('[data-leg-after]').forEach(function (slot) { slot.hidden = true; });
    }

    function showListLeg(from, to, leg, mode) {
        var slot = document.querySelector('[data-leg-after="' + from.id + '"]');
        if (!slot) return;
        slot.textContent = '↓ ' + leg.duration.text + ' ' + modeWord(mode) + ' to ' + to.name;
        slot.hidden = false;
    }

    // About when to leave the lodging for what's first, or to be back after
    // what's last. Only next to something with a time.
    function showLodgingTime(from, to, leg) {
        if (planMode) return;
        var at = function (stop) { return dayRoute.map(function (r) { return r.id; }).indexOf(stop.id); };
        if (!dayRoute || at(to) !== at(from) + 1) return; // something not on the map is in between
        var before = dayRoute[at(from)], after = dayRoute[at(to)];
        var minutes = Math.ceil(leg.duration.value / 60);
        if (before.kind === 'leave' && after.time) setLodgingTime(before.id, after.time, -minutes);
        if (after.kind === 'return' && before.ends) setLodgingTime(after.id, before.ends, minutes);
    }

    function setLodgingTime(id, time, change) {
        var cell = document.querySelector('[data-lodging-time="' + id + '"]');
        if (!cell) return;
        var total = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + change + 1440) % 1440;
        cell.textContent = '~' + clock(Math.floor(total / 60) + ':' + ('0' + total % 60).slice(-2));
        cell.title = 'Estimated from the travel time';
    }

    // ---- Finding positions ---------------------------------------------

    // Look-ups lean towards where the day is (an item already placed, else
    // the day's destination) so a bare "Pantheon" finds the one in town.
    function lookUp(service, stop, near) {
        return new Promise(function (resolve) {
            var request = { query: stop.location, fields: ['place_id', 'geometry'] };
            if (near) request.locationBias = { center: near, radius: 30000 };
            service.findPlaceFromQuery(request, function (results, status) {
                var place = status === google.maps.places.PlacesServiceStatus.OK && results && results[0];
                var at = place && place.geometry && place.geometry.location;
                resolve(at ? { lat: at.lat(), lng: at.lng(), placeId: place.place_id || null } : null);
            });
        });
    }

    function findNear(service) {
        var placed = stops.concat(bookings).filter(function (s) { return s.lat != null && s.lng != null; })[0];
        if (placed) return Promise.resolve({ lat: Number(placed.lat), lng: Number(placed.lng) });
        if (!data.destination) return Promise.resolve(null);
        return lookUp(service, { location: data.destination }, null).then(function (found) {
            return found ? { lat: found.lat, lng: found.lng } : null;
        });
    }

    function saveBack(stop) {
        if (!canEdit || !stop.id) return;
        var what = stop.bookingId ? '/bookings/' + encodeURIComponent(stop.bookingId) : '/itinerary/' + encodeURIComponent(stop.id);
        fetch('/trips/' + encodeURIComponent(tripId) + what + '/coords', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat: stop.lat, lng: stop.lng, place_id: stop.placeId, location: stop.location })
        }).catch(function () { /* the map still works; it looks up again next time */ });
    }

    function locateAll() {
        var service = new google.maps.places.PlacesService(map);
        var needed = stops.concat(bookings).filter(function (s) { return (s.lat == null || s.lng == null) && s.location; });
        if (!needed.length) return Promise.resolve();
        return findNear(service).then(function (near) {
            return Promise.all(needed.map(function (stop) {
                return lookUp(service, stop, near).then(function (found) {
                    if (found) {
                        stop.lat = found.lat;
                        stop.lng = found.lng;
                        stop.placeId = found.placeId;
                        saveBack(stop);
                    } else {
                        stop.notFound = true;
                    }
                });
            }));
        });
    }

    function centerOnDestination() {
        if (!data.destination) return;
        new google.maps.places.PlacesService(map).findPlaceFromQuery(
            { query: data.destination, fields: ['geometry'] },
            function (results, status) {
                var g = status === google.maps.places.PlacesServiceStatus.OK && results && results[0] && results[0].geometry;
                if (!g) return;
                if (g.viewport) map.fitBounds(g.viewport);
                else { map.setCenter(g.location); map.setZoom(13); }
            }
        );
    }

    // ---- Pins -------------------------------------------------------------

    var openPin = {};       // activity id -> shows its pin's details

    // Two stops (or two bookings) at one spot would hide each other's pin, so
    // they share one ("2, 3") whose details show each of them.
    function groupByPlace(items) {
        var groups = {};
        items.forEach(function (stop) {
            var key = Number(stop.lat).toFixed(5) + ',' + Number(stop.lng).toFixed(5);
            (groups[key] = groups[key] || []).push(stop);
        });
        return Object.keys(groups).map(function (key) { return groups[key]; });
    }

    var info = null;
    var markers = [];

    // `fit` also moves the map to show them all.
    function addMarkers(fit) {
        if (!info) {
            info = new google.maps.InfoWindow();
            info.addListener('closeclick', function () { markRows([]); });
        }
        info.close();
        markRows([]);
        markers.forEach(function (marker) { marker.setMap(null); });
        markers = [];
        var bounds = new google.maps.LatLngBounds();
        drawBookings();
        bookings.filter(isPlaced).forEach(function (b) { bounds.extend({ lat: Number(b.lat), lng: Number(b.lng) }); });
        groupByPlace(located).forEach(function (group) {
            var position = { lat: Number(group[0].lat), lng: Number(group[0].lng) };
            var marker = new google.maps.Marker({
                map: map,
                position: position,
                label: {
                    text: group.map(function (s) { return s.number; }).join(', '),
                    color: '#fff', fontWeight: '600', fontSize: group.length > 1 ? '11px' : '14px'
                },
                title: group.map(function (s) { return s.number + '. ' + stopLabel(s); }).join('\n')
            });
            function show() {
                var content = document.createElement('div');
                group.forEach(function (stop) { content.appendChild(details(stop, position)); });
                info.setContent(content);
                info.open({ map: map, anchor: marker });
                markRows(group);
            }
            marker.addListener('click', show);
            markers.push(marker);
            group.forEach(function (stop) {
                openPin[stop.id] = function () { map.panTo(position); show(); };
            });
            bounds.extend(position);
        });
        if (!fit) return;
        if (located.length + bookings.filter(isPlaced).length === 1) {
            map.setCenter(bounds.getCenter());
            map.setZoom(15);
        } else {
            map.fitBounds(bounds, 40);
        }
    }

    function isPlaced(item) { return item.lat != null && item.lng != null; }

    // A booking's pin is a circle centred on its spot, so a numbered pin for
    // the same place, which stands on its point, still shows above it.
    var bookingsDrawn = false;
    function drawBookings() {
        if (bookingsDrawn) return;
        bookingsDrawn = true;
        groupByPlace(bookings.filter(isPlaced)).forEach(function (group) {
            var position = { lat: Number(group[0].lat), lng: Number(group[0].lng) };
            var marker = new google.maps.Marker({
                map: map,
                position: position,
                icon: {
                    path: google.maps.SymbolPath.CIRCLE, scale: 14,
                    fillColor: '#fff', fillOpacity: 1, strokeColor: '#0d6efd', strokeWeight: 2
                },
                label: { text: group[0].icon, fontSize: '15px' },
                title: group.map(function (b) { return b.type + ': ' + b.name; }).join('\n'),
                zIndex: 0 // under the day's numbered pins
            });
            function show() {
                var content = document.createElement('div');
                group.forEach(function (b) { content.appendChild(bookingDetails(b, position)); });
                info.setContent(content);
                info.open({ map: map, anchor: marker });
                markRows([]);
            }
            marker.addListener('click', show);
            group.forEach(function (b) {
                openPin[b.id] = function () { map.panTo(position); show(); };
            });
        });
    }

    function line(text) {
        var div = document.createElement('div');
        div.className = 'small text-muted';
        div.textContent = text;
        return div;
    }

    function bookingDetails(booking, position) {
        var box = document.createElement('div');
        box.className = 'day-map-details';
        var title = document.createElement('strong');
        title.textContent = booking.icon + ' ' + booking.name;
        box.appendChild(title);
        if (booking.when) box.appendChild(line(booking.when));
        box.appendChild(line(booking.location));
        var view = document.createElement('a');
        view.className = 'small me-3';
        view.textContent = 'View booking';
        view.href = '/trips/' + encodeURIComponent(tripId) + '/bookings#booking-' + encodeURIComponent(booking.bookingId);
        box.appendChild(view);
        box.appendChild(googleMapsLink(booking, position));
        return box;
    }

    function googleMapsLink(stop, position) {
        var link = document.createElement('a');
        link.target = '_blank';
        link.rel = 'noopener';
        link.className = 'small';
        link.textContent = 'Open in Google Maps';
        link.href = 'https://www.google.com/maps/search/?api=1&query=' +
            encodeURIComponent(stop.location || (position.lat + ',' + position.lng)) +
            (stop.placeId ? '&query_place_id=' + encodeURIComponent(stop.placeId) : '');
        return link;
    }

    function details(stop, position) {
        var box = document.createElement('div');
        box.className = 'day-map-details';
        var title = document.createElement('strong');
        title.textContent = stop.number + '. ' + stopLabel(stop);
        box.appendChild(title);
        if (stop.location) box.appendChild(line(stop.location));
        var row = rowOf(stop);
        if (row) {
            var find = document.createElement('button');
            find.type = 'button';
            find.className = 'btn btn-link btn-sm p-0 me-3';
            find.textContent = 'Show in list';
            find.addEventListener('click', function () {
                if (row.offsetParent === null) panel.dispatchEvent(new CustomEvent('daymap:list')); // itinerary.js swaps back
                row.scrollIntoView({ block: 'center', behavior: 'smooth' });
            });
            box.appendChild(find);
        }
        box.appendChild(googleMapsLink(stop, position));
        return box;
    }

    // ---- The day's list ------------------------------------------------------

    // While the day is being planned its list is hidden and the plan has a
    // card for each activity instead, so the one showing comes first.
    function rowOf(stop) {
        var found = Array.prototype.slice.call(document.querySelectorAll('[data-activity-row="' + stop.id + '"]'));
        return found.filter(function (row) { return row.offsetParent !== null; })[0] || found[found.length - 1] || null;
    }

    // Highlights the open pin's activities.
    function markRows(group) {
        document.querySelectorAll('[data-activity-row].is-on-map').forEach(function (row) { row.classList.remove('is-on-map'); });
        group.forEach(function (stop) {
            var row = rowOf(stop);
            if (row) row.classList.add('is-on-map');
        });
    }

    function markNotFound() {
        stops.concat(bookings).forEach(function (stop) {
            if (openPin[stop.id]) return;
            document.querySelectorAll('[data-map-pin="' + stop.id + '"]').forEach(function (badge) {
                badge.classList.add('is-off');
                badge.title = 'Its location couldn\'t be found on the map';
            });
        });
    }

    var wantedPin = null;   // clicked before the pins were ready
    document.addEventListener('click', function (e) {
        var badge = e.target.closest && e.target.closest('[data-map-pin]');
        if (!badge) return;
        wantedPin = badge.getAttribute('data-map-pin');
        if (!panel.classList.contains('show')) bootstrap.Collapse.getOrCreateInstance(panel, { toggle: false }).show();
        mapEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        showWantedPin();
    });
    function showWantedPin() {
        if (wantedPin === null || !openPin[wantedPin]) return;
        openPin[wantedPin]();
        wantedPin = null;
    }

    // ---- Route ------------------------------------------------------------

    function clearRoute() {
        if (!routeLayer) return;
        (Array.isArray(routeLayer) ? routeLayer : [routeLayer]).forEach(function (layer) { layer.setMap(null); });
        routeLayer = null;
    }

    function modeWord(mode) {
        return { WALKING: 'walk', TRANSIT: 'by transit', DRIVING: 'drive' }[mode] || '';
    }

    function legText(from, to, leg, mode) {
        return from.number + ' → ' + to.number + ': ' +
            leg.duration.text + ' ' + modeWord(mode) + ' (' + leg.distance.text + ')';
    }

    // What the route goes through, in order: the activities on the map and,
    // when the trip's days start and end at the lodging, the lodging's pin.
    // While planning, the plan's order between its starting point and tonight's.
    var planStart = null;
    function routePath() {
        if (!dayRoute) return located;
        var atStay = function (entry) {
            var pin = entry && bookings.filter(function (b) { return b.id === entry.booking && isPlaced(b); })[0];
            return pin ? { id: entry.id, place: pin.id, number: pin.icon, name: pin.name, lat: pin.lat, lng: pin.lng, location: pin.location, placeId: pin.placeId } : null;
        };
        var path;
        if (planMode) {
            var from = bookings.filter(function (b) { return planStart && b.location === planStart; })[0];
            var last = dayRoute[dayRoute.length - 1];
            path = [atStay(from && { id: 'plan-start', booking: from.id })]
                .concat(located, last.kind === 'return' || last.kind === 'check-in' ? atStay(last) : null);
        } else {
            path = dayRoute.map(function (entry) {
                return entry.booking ? atStay(entry) : located.filter(function (s) { return s.id === entry.id; })[0];
            });
        }
        // The same lodging twice running (nothing on the map between) is one stop.
        return path.filter(Boolean).filter(function (stop, i, all) {
            return !stop.place || !all[i + 1] || all[i + 1].place !== stop.place;
        });
    }

    function pathKey() {
        return routePath().map(function (s) { return s.place || s.id; }).join() + currentMode();
    }

    function point(stop) { return { lat: Number(stop.lat), lng: Number(stop.lng) }; }

    function request(service, from, to, mode, waypoints) {
        return new Promise(function (resolve) {
            service.route({
                origin: point(from),
                destination: point(to),
                waypoints: waypoints || [],
                travelMode: mode
            }, function (result, status) {
                resolve(status === 'OK' ? result : { failed: status });
            });
        });
    }

    function render(result) {
        return new google.maps.DirectionsRenderer({
            map: map,
            directions: result,
            suppressMarkers: true,
            preserveViewport: true,
            polylineOptions: { strokeColor: '#0d6efd', strokeOpacity: 0.8, strokeWeight: 5 }
        });
    }

    function dashedLine(path) {
        return new google.maps.Polyline({
            map: map,
            path: path.map(point),
            strokeOpacity: 0,
            icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.7, scale: 3 }, offset: '0', repeat: '14px' }]
        });
    }

    // Straight dashed lines when no route can be had (no Directions access,
    // or no route for that mode, e.g. across water).
    function drawFallback(reason) {
        clearRoute();
        routeLayer = dashedLine(routePath());
        clearLegs();
        addLeg(reason === 'REQUEST_DENIED'
            ? 'Travel times are unavailable (the Directions API is not enabled for this key).'
            : 'No ' + modeWord(currentMode()).replace('by ', '') + ' route found between these stops.', true);
    }

    function currentMode() {
        var checked = document.querySelector('input[name="day-map-mode"]:checked');
        return checked ? checked.value : 'WALKING';
    }

    function drawRoute() {
        clearRoute();
        clearLegs();
        clearListLegs();
        var path = routePath();
        if (path.length < 2) return;
        var run = ++routeRun;
        var mode = currentMode();
        var service = new google.maps.DirectionsService();

        // Walking and driving take one request with waypoints; transit allows
        // no waypoints, so it is asked leg by leg.
        var chunks = [];
        if (mode === 'TRANSIT') {
            for (var i = 0; i < path.length - 1; i++) chunks.push(path.slice(i, i + 2));
        } else {
            for (var j = 0; j < path.length - 1; j += MAX_WAYPOINTS + 1) {
                chunks.push(path.slice(j, j + MAX_WAYPOINTS + 2));
            }
        }

        setStatus('Finding the route…');
        Promise.all(chunks.map(function (chunk) {
            var middle = chunk.slice(1, -1).map(function (s) { return { location: point(s), stopover: true }; });
            return request(service, chunk[0], chunk[chunk.length - 1], mode, middle)
                .then(function (result) { return { chunk: chunk, result: result }; });
        })).then(function (done) {
            if (run !== routeRun) return;
            var failed = done.filter(function (d) { return d.result.failed; });
            // Transit legs without a route each get a link instead, below.
            var denied = failed.length > 0 && failed[0].result.failed === 'REQUEST_DENIED';
            if (failed.length === done.length && (mode !== 'TRANSIT' || denied)) {
                drawFallback(failed[0].result.failed);
                setStatus(summary());
                return;
            }
            routeLayer = [];
            clearLegs();
            var totalSeconds = 0;
            if (mode === 'TRANSIT' && failed.length) {
                addLeg('Transit times aren\'t available here for ' +
                    (failed.length === done.length ? 'these stops' : 'some stops') + ', but Google Maps may have them.', true);
            }
            done.forEach(function (d) {
                if (d.result.failed) {
                    routeLayer.push(dashedLine(d.chunk));
                    if (mode === 'TRANSIT') {
                        addTransitLink(d.chunk[0], d.chunk[1]);
                        return;
                    }
                    addLeg(d.chunk[0].number + ' → ' + d.chunk[d.chunk.length - 1].number +
                        ': no ' + modeWord(mode).replace('by ', '') + ' route found', true);
                    return;
                }
                routeLayer.push(render(d.result));
                d.result.routes[0].legs.forEach(function (leg, k) {
                    totalSeconds += leg.duration.value;
                    addLeg(legText(d.chunk[k], d.chunk[k + 1], leg, mode));
                    showListLeg(d.chunk[k], d.chunk[k + 1], leg, mode);
                    showLodgingTime(d.chunk[k], d.chunk[k + 1], leg);
                });
            });
            setStatus(summary(totalSeconds));
        });
    }

    function summary(travelSeconds) {
        var missing = stops.concat(bookings).filter(function (s) { return !isPlaced(s); });
        var text = !stops.length ? 'No activities on the map yet' : located.length + (located.length === 1 ? ' stop' : ' stops');
        var booked = bookings.filter(isPlaced).length;
        if (booked) text += ' · ' + booked + (booked === 1 ? ' booking' : ' bookings');
        if (travelSeconds) {
            var mins = Math.round(travelSeconds / 60);
            text += ' · ' + (mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min' : mins + ' min') + ' travelling';
        }
        if (missing.length) {
            text += ' · not found: ' + missing.map(function (s) { return s.name; }).join(', ');
        }
        return text;
    }

    // ---- Opening ----------------------------------------------------------

    var started = false;
    function start() {
        if (started) return;
        started = true;
        if (authFailed) {
            window.gm_authFailure();
            mapEl.classList.add('d-none');
            return;
        }
        if (!mapsReady()) {
            setStatus('The map could not load.');
            mapEl.classList.add('d-none');
            return;
        }
        map = new google.maps.Map(mapEl, {
            center: { lat: 20, lng: 0 },
            zoom: 2,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
            clickableIcons: true
        });
        // public/js/dayExplore.js searches around this map.
        panel.dayMap = { map: map, stops: stops };
        panel.dispatchEvent(new CustomEvent('daymap:ready', { detail: panel.dayMap }));

        if (stops.length + bookings.length === 0) {
            setStatus('Add a location to this day\'s activities to see them here.');
            centerOnDestination();
            return;
        }

        setStatus('Finding places…');
        locateAll().then(function () {
            located = stops.filter(function (s) { return s.lat != null && s.lng != null; });
            if (located.length === 0 && !bookings.some(isPlaced)) {
                markNotFound();
                setStatus('Couldn\'t find this day\'s locations on the map.');
                centerOnDestination();
                return;
            }
            pinned = true;
            addMarkers(true);
            markNotFound();
            setStatus(summary());
            drawRoute();
            showWantedPin();
        });
    }

    // ---- Following the plan ------------------------------------------------

    // public/js/dayPlan.js says what order it has the activities in, before
    // anything is saved: renumber the pins now, and ask for the route once the
    // moving stops, since each one is a request to Google.
    var pinned = false;
    var routeTimer = null;
    var planMode = null;
    function setMode(mode) {
        var radio = document.querySelector('input[name="day-map-mode"][value="' + mode + '"]');
        if (radio) radio.checked = true;
    }
    panel.addEventListener('dayplan:order', function (e) {
        var plan = e.detail;
        var before = pathKey();
        stops.sort(function (a, b) { return plan.ids.indexOf(a.id) - plan.ids.indexOf(b.id); });
        stops.forEach(function (stop, i) {
            stop.number = i + 1;
            stop.time = plan.times[stop.id] || null;
        });
        // The way of travelling picked in the plan, until it's closed.
        if (plan.mode !== planMode) setMode(plan.mode || savedMode || 'WALKING');
        planMode = plan.mode;
        planStart = plan.start;
        if (!pinned) return; // the first drawing uses this order

        located = stops.filter(function (s) { return s.lat != null && s.lng != null; });
        addMarkers(plan.fit);
        if (pathKey() === before) return;
        routeRun++; // a route still being looked up is for the old order
        clearRoute();
        clearLegs();
        setStatus('Finding the route…');
        clearTimeout(routeTimer);
        routeTimer = setTimeout(function () {
            if (routePath().length > 1) drawRoute();
            else setStatus(summary());
        }, 600);
    });

    // Travel mode, remembered across days.
    var savedMode = null;
    try { savedMode = localStorage.getItem(MODE_KEY); } catch (e) { /* private mode */ }
    if (savedMode) setMode(savedMode);
    updateGoogleRoutes();
    document.querySelectorAll('input[name="day-map-mode"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
            savedMode = currentMode();
            updateGoogleRoutes();
            try { localStorage.setItem(MODE_KEY, savedMode); } catch (e) { /* ignore */ }
            if (map && routePath().length > 1) drawRoute();
        });
    });

    // The day's route in Google Maps, travelling the same way. Transit there
    // takes no stops in between, so with some the choice is left to Google.
    function updateGoogleRoutes() {
        document.querySelectorAll('[data-google-route]').forEach(function (link) {
            var url = new URL(link.href);
            var mode = savedMode || 'WALKING';
            if (mode === 'TRANSIT' && url.searchParams.has('waypoints')) url.searchParams.delete('travelmode');
            else url.searchParams.set('travelmode', mode.toLowerCase());
            link.href = url.href;
        });
    }

    // Open or closed, remembered across days on wide screens. Until someone
    // chooses, it opens for a day with something to show.
    function rememberOpen(value) {
        if (!wide.matches) return;
        try { localStorage.setItem(OPEN_KEY, value); } catch (e) { /* ignore */ }
    }
    panel.addEventListener('shown.bs.collapse', function () {
        rememberOpen('1');
        start();
    });
    panel.addEventListener('hidden.bs.collapse', function () { rememberOpen('0'); });

    var choice = null;
    try { choice = localStorage.getItem(OPEN_KEY); } catch (e) { /* ignore */ }
    if (wide.matches && (choice === '1' || (choice === null && stops.length + bookings.length > 0))) {
        panel.classList.add('show');
        var toggle = document.getElementById('day-map-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', 'true');
        if (document.readyState === 'complete') start();
        else window.addEventListener('load', start);
    }
})();
