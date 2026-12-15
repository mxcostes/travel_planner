// Itinerary day bar ([data-day-bar]): picking a day loads a new page, which
// would put a long bar back at its first day. Remember how far it was
// scrolled when a day is clicked and put it back on the next page. Arriving
// any other way (a link to ?date=), scroll the picked day into view instead.
(function () {
    'use strict';
    var bar = document.querySelector('[data-day-bar]');
    if (!bar) return;
    var list = bar.querySelector('.pagination');
    // Both the container and the list can scroll (see .pagination-container
    // and .pagination in styles.css); whichever overflows is the one in use.
    var scrollers = [bar, list].filter(Boolean);
    var key = 'kosmos:day-bar:' + bar.getAttribute('data-day-bar');

    bar.addEventListener('click', function (e) {
        if (!e.target.closest('a.page-link')) return;
        try {
            sessionStorage.setItem(key, JSON.stringify(scrollers.map(function (el) { return el.scrollLeft; })));
        } catch (err) { /* storage off: the bar just starts at the picked day */ }
    });

    var saved = null;
    try {
        saved = JSON.parse(sessionStorage.getItem(key));
        sessionStorage.removeItem(key);
    } catch (err) { saved = null; }

    if (Array.isArray(saved)) {
        scrollers.forEach(function (el, i) { el.scrollLeft = saved[i] || 0; });
    }

    // Make sure the picked day is visible (it is after a click; this covers
    // arriving from elsewhere, or a window narrower than last time). Only the
    // bar scrolls - scrollIntoView would move the page too.
    var active = bar.querySelector('.page-item.active');
    if (!active) return;
    scrollers.forEach(function (el) {
        if (el.scrollWidth <= el.clientWidth) return;
        var box = el.getBoundingClientRect();
        var item = active.getBoundingClientRect();
        if (item.left < box.left) {
            el.scrollLeft -= box.left - item.left + 16;
        } else if (item.right > box.right) {
            el.scrollLeft += item.right - box.right + 16;
        }
    });
})();
