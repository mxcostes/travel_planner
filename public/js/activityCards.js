// Fills <div data-activity-cards> placeholders with Viator activity cards
// from GET /trips/:trip_id/activities/cards.
//
//   <div data-activity-cards data-trip-id="12" data-destination="Paris, France"
//        data-count="6" data-layout="grid|compact">
//     ...fallback content (plain affiliate link), kept if no cards come back...
//   </div>
//
// Everything from the API goes in through textContent / attributes, never
// innerHTML, so a product title can't inject markup.
(function () {
    'use strict';

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function formatPrice(amount, currency) {
        if (typeof amount !== 'number') return null;
        try {
            return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 0 }).format(Math.ceil(amount));
        } catch (e) {
            return '$' + Math.ceil(amount);
        }
    }

    function formatDuration(minutes) {
        if (!minutes) return null;
        if (minutes < 60) return minutes + ' min';
        if (minutes >= 24 * 60) {
            var days = Math.round(minutes / (24 * 60));
            return days + (days === 1 ? ' day' : ' days');
        }
        var hours = minutes / 60;
        return (Number.isInteger(hours) ? hours : hours.toFixed(1)) + ' hr';
    }

    function ratingLine(product) {
        if (product.rating === null || !product.reviewCount) return null;
        return '★ ' + product.rating.toFixed(1) + ' (' + product.reviewCount.toLocaleString() + ')';
    }

    function link(url, className) {
        var a = el('a', className);
        a.href = url;
        a.target = '_blank';
        a.rel = 'sponsored noopener noreferrer';
        return a;
    }

    function gridCard(product) {
        var col = el('div', 'col-12 col-sm-6 col-lg-4');
        var a = link(product.url, 'card h-100 text-decoration-none text-reset activity-card');
        if (product.image) {
            var img = el('img', 'card-img-top');
            img.src = product.image;
            img.alt = '';
            img.loading = 'lazy';
            img.style.aspectRatio = '3 / 2';
            img.style.objectFit = 'cover';
            a.appendChild(img);
        }
        var body = el('div', 'card-body d-flex flex-column p-2');
        body.appendChild(el('div', 'fw-semibold small mb-1', product.title));

        var meta = [ratingLine(product), formatDuration(product.durationMinutes)].filter(Boolean).join(' · ');
        if (meta) body.appendChild(el('div', 'small text-muted', meta));

        var bottom = el('div', 'mt-auto pt-2 d-flex justify-content-between align-items-end gap-2');
        var price = formatPrice(product.price, product.currency);
        bottom.appendChild(el('span', 'small', price ? 'from ' + price : ''));
        if (product.freeCancellation) {
            bottom.appendChild(el('span', 'badge text-bg-light border small fw-normal', 'Free cancellation'));
        }
        body.appendChild(bottom);
        a.appendChild(body);
        col.appendChild(a);
        return col;
    }

    function compactCard(product) {
        var a = link(product.url, 'd-flex gap-2 align-items-center text-decoration-none text-reset py-2 border-top activity-card');
        if (product.image) {
            var img = el('img', 'rounded flex-shrink-0');
            img.src = product.image;
            img.alt = '';
            img.loading = 'lazy';
            img.width = 64;
            img.height = 48;
            img.style.objectFit = 'cover';
            a.appendChild(img);
        }
        var text = el('div', 'small');
        text.appendChild(el('div', 'fw-semibold', product.title));
        var price = formatPrice(product.price, product.currency);
        var meta = [ratingLine(product), price ? 'from ' + price : null].filter(Boolean).join(' · ');
        if (meta) text.appendChild(el('div', 'text-muted', meta));
        a.appendChild(text);
        return a;
    }

    function render(container, data) {
        var layout = container.getAttribute('data-layout') || 'grid';
        var frag = document.createDocumentFragment();

        if (layout === 'compact') {
            data.products.forEach(function (p) { frag.appendChild(compactCard(p)); });
        } else {
            var row = el('div', 'row g-2');
            data.products.forEach(function (p) { row.appendChild(gridCard(p)); });
            frag.appendChild(row);
        }

        var footer = el('div', 'd-flex flex-wrap justify-content-between align-items-center gap-2 mt-2');
        if (data.destination && data.destination.url) {
            var more = link(data.destination.url, 'btn btn-sm btn-outline-primary');
            more.textContent = 'See all in ' + data.destination.name;
            footer.appendChild(more);
        }
        var note = el('span', 'small text-muted');
        note.appendChild(document.createTextNode('Powered by Viator · Affiliate links - we may earn a commission. '));
        var disclosure = el('a', null, 'Learn more');
        disclosure.href = '/affiliate-disclosure';
        note.appendChild(disclosure);
        footer.appendChild(note);
        frag.appendChild(footer);

        container.replaceChildren(frag);
        container.setAttribute('data-loaded', 'true');
    }

    // The category picked in the filter chips ([data-activity-filters]), if any.
    var filter = { tag: '', label: '' };

    function load(container) {
        var tripId = container.getAttribute('data-trip-id');
        var destination = container.getAttribute('data-destination');
        if (!tripId || !destination) return Promise.resolve(false);

        var params = new URLSearchParams({ destination: destination, count: container.getAttribute('data-count') || '6' });
        if (filter.tag) params.set('tag', filter.tag);
        container.setAttribute('aria-busy', 'true');
        // Give up after 20s so a stuck request falls back to the plain link
        // (or the empty text) instead of "Loading..." forever. The server's
        // own Viator calls time out well before this.
        var controller = window.AbortController ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;
        var label = filter.label;
        // Quick category changes overlap; only the latest request may draw.
        var seq = container._seq = (container._seq || 0) + 1;
        var stale = function () { return container._seq !== seq; };
        return fetch('/trips/' + encodeURIComponent(tripId) + '/activities/cards?' + params.toString(), {
            headers: { Accept: 'application/json' },
            credentials: 'same-origin',
            signal: controller ? controller.signal : undefined
        })
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (data) {
                if (stale()) return true;
                if (data && data.noMatches) {
                    // A known place with nothing in the picked category: say
                    // so here rather than showing the unfiltered fallback.
                    var note = el('p', 'small text-muted mb-0',
                        'No ' + (label || 'matching') + ' activities found here. Try another type.');
                    container.replaceChildren(note);
                    return true;
                }
                if (!data || !data.available || !data.products || data.products.length === 0) return false;
                render(container, data);
                return true;
            })
            .catch(function () { return stale(); })
            .finally(function () {
                if (timer) clearTimeout(timer);
                if (!stale()) container.removeAttribute('aria-busy');
            });
    }

    // Load a page placeholder, putting back what the server rendered in it
    // (the plain link, or the empty text) when no cards come back - so a
    // category with no results doesn't leave the previous category's cards.
    function show(container) {
        if (!container._fallback) {
            container._fallback = Array.prototype.map.call(container.childNodes, function (n) { return n.cloneNode(true); });
        }
        container.classList.add('activity-cards-loading');
        var request = load(container);
        var seq = container._seq;
        return request.then(function (ok) {
            if (container._seq !== seq) return ok; // a newer category took over
            container.classList.remove('activity-cards-loading');
            if (!ok) {
                container.replaceChildren.apply(container, container._fallback.map(function (n) { return n.cloneNode(true); }));
                // Placeholders with no fallback link say so instead of "Loading..." forever.
                var empty = container.getAttribute('data-empty-text');
                if (empty) container.textContent = empty;
            }
            return ok;
        });
    }

    // Cards in a closed place wait until it's opened: most are never looked at.
    function showAll() {
        document.querySelectorAll('[data-activity-cards]').forEach(function (container) {
            var fold = container.closest('details');
            container._due = Boolean(fold && !fold.open);
            if (!container._due) show(container);
        });
    }

    function showWhenOpened() {
        document.querySelectorAll('details').forEach(function (fold) {
            fold.addEventListener('toggle', function () {
                if (!fold.open) return;
                fold.querySelectorAll('[data-activity-cards]').forEach(function (container) {
                    if (container._due) { container._due = false; show(container); }
                });
            });
        });
    }

    // Filter chips: one category at a time (Viator ANDs categories together,
    // which would mostly return nothing). Reloads every card block, then tells
    // the "somewhere else?" search (public/js/activitySearch.js) to rerun.
    function setUpFilters() {
        var group = document.querySelector('[data-activity-filters]');
        if (!group) return;
        group.addEventListener('click', function (e) {
            var chip = e.target.closest('button[data-tag]');
            if (!chip || chip.getAttribute('aria-pressed') === 'true') return;
            group.querySelectorAll('button[data-tag]').forEach(function (b) {
                var on = b === chip;
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
                b.classList.toggle('btn-primary', on);
                b.classList.toggle('btn-outline-secondary', !on);
            });
            filter.tag = chip.getAttribute('data-tag') || '';
            filter.label = filter.tag ? chip.textContent.trim() : '';
            showAll();
            document.dispatchEvent(new CustomEvent('kosmos:activity-filter', { detail: { tag: filter.tag, label: filter.label } }));
        });
    }

    window.KosmosActivityCards = {
        load: load,
        currentFilter: function () { return { tag: filter.tag, label: filter.label }; }
    };

    document.addEventListener('DOMContentLoaded', function () {
        setUpFilters();
        showWhenOpened();
        showAll();
    });
})();
