// Keeps your place when a click reloads the page you are on. Edit, Save,
// Cancel, Delete and the like are links and forms that come straight back to
// the same page (a POST that redirects back, or ?edit=N), which would start
// you at the top again. Just before such a click goes through, remember how
// far the page - and every [data-keep-scroll] box inside it - was scrolled;
// put them back when that page loads. An element marked [data-keep-in-view]
// (the form being edited) is then nudged into view if it isn't already.
// Loaded on every page from the navbar partials; does nothing on its own.
(function () {
    'use strict';
    var KEY = 'kosmos:keep-place';
    var MAX_AGE = 60 * 1000; // a save that never came back must not move a later visit

    function samePage(url) {
        try {
            var u = new URL(url, location.href);
            return u.origin === location.origin && u.pathname === location.pathname;
        } catch (e) { return false; }
    }

    function boxes() {
        return Array.prototype.slice.call(document.querySelectorAll('[data-keep-scroll]'));
    }

    function remember() {
        var inner = {};
        boxes().forEach(function (el) { inner[el.getAttribute('data-keep-scroll')] = el.scrollTop; });
        try {
            sessionStorage.setItem(KEY, JSON.stringify({
                path: location.pathname,
                x: window.scrollX,
                y: window.scrollY,
                inner: inner,
                at: Date.now()
            }));
        } catch (e) { /* storage off: the page just starts at the top */ }
    }

    // Bubble phase, so a page script that handles the click or submit itself
    // (and calls preventDefault) is seen and skipped.
    document.addEventListener('click', function (e) {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        var link = e.target.closest && e.target.closest('a[href]');
        if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
        if (link.closest('nav, [data-keep-place="off"]')) return; // the menu is a fresh start
        var href = link.getAttribute('href');
        if (!href || href.charAt(0) === '#' || /^(javascript|mailto|tel):/i.test(href)) return;
        if (samePage(link.href)) remember();
    });

    document.addEventListener('submit', function (e) {
        if (e.defaultPrevented) return;
        var form = e.target;
        if (form.target === '_blank' || form.closest('[data-keep-place="off"]')) return;
        // A POST usually redirects to the page it came from, so save for this
        // page; a form that lands elsewhere just leaves it unused.
        remember();
    });

    function restore() {
        var saved = null;
        try {
            saved = JSON.parse(sessionStorage.getItem(KEY));
        } catch (e) { saved = null; }
        if (!saved || saved.path !== location.pathname || Date.now() - saved.at > MAX_AGE) return null;
        try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }

        boxes().forEach(function (el) {
            var top = saved.inner && saved.inner[el.getAttribute('data-keep-scroll')];
            if (typeof top === 'number') el.scrollTop = top;
        });
        window.scrollTo(saved.x || 0, saved.y || 0);
        return saved;
    }

    // Bring the item being edited into view within its own scroll box, then
    // on the page, moving as little as possible.
    function showEdited() {
        var target = document.querySelector('[data-keep-in-view]');
        if (!target) return;
        var box = target.closest('[data-keep-scroll]');
        if (box) {
            var b = box.getBoundingClientRect();
            var t = target.getBoundingClientRect();
            if (t.top < b.top) box.scrollTop -= b.top - t.top + 8;
            else if (t.bottom > b.bottom) box.scrollTop += Math.min(t.bottom - b.bottom + 8, t.top - b.top - 8);
        }
        var r = target.getBoundingClientRect();
        if (r.top < 0 || r.top > window.innerHeight - 40) {
            target.scrollIntoView({ block: 'center' });
        }
    }

    var saved = null;
    function onReady() {
        saved = restore();
        showEdited();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady);
    else onReady();

    // Images and maps can still change the page's height after that; put the
    // page back once more when everything has loaded.
    window.addEventListener('load', function () {
        if (saved) window.scrollTo(saved.x || 0, saved.y || 0);
        showEdited();
    });
})();
