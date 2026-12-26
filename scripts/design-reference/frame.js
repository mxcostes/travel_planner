// Runs first inside every page of the design reference. The pages are the
// app's real markup, styles and scripts; this stands in for the server behind
// them and lets the viewer around them pick an element.
(function () {
    'use strict';
    var D = window.KREF;
    var id = document.documentElement.getAttribute('data-page');
    var tell = function (message) { message.kref = true; message.page = id; parent.postMessage(message, '*'); };

    // ---- The server's answers -------------------------------------------
    var json = function (body, status) {
        return Promise.resolve(new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } }));
    };
    window.fetch = function (url, options) {
        url = String(url && url.url || url);
        if (/\/activities\/cards/.test(url)) return json(D.cards);
        if (/\/packing_list\/update\//.test(url)) return new Promise(function () {}); // keep the tick, skip the reload
        if (/\/travel-times$/.test(url)) {
            var times = {};
            JSON.parse(options.body).pairs.forEach(function (p, i) { times[p[0] + '>' + p[1]] = { minutes: 8 + (i * 5) % 17 }; });
            return json({ times: times });
        }
        if (/\/coords$/.test(url)) return json({ success: true });
        return json({ error: 'Not available in the design reference' }, 503);
    };

    // ---- Links and forms go to the matching page --------------------------
    function pageFor(href, method) {
        var url;
        try { url = new URL(href, 'https://kosmos.example' + (D.urls[id] || '/')); } catch (e) { return null; }
        if (url.host !== 'kosmos.example') return null;
        var path = url.pathname.replace(/\/$/, '') || '/';
        var full = path + url.search;
        if (method === 'POST') {
            for (var i = 0; i < D.posts.length; i++) if (new RegExp(D.posts[i][0]).test(path)) return D.posts[i][1];
            return null;
        }
        if (D.links[full]) return D.links[full];
        path = path.replace(/^\/trips\/\d+/, '/trips/1');
        if (/[?&]edit=\d/.test(url.search) && D.links[path + '?edit']) return D.links[path + '?edit'];
        if (D.links[path]) return D.links[path];
        for (var j = 0; j < D.gets.length; j++) if (new RegExp(D.gets[j][0]).test(path)) return D.gets[j][1];
        return null;
    }
    window.addEventListener('click', function (e) {
        var a = !picking && e.target.closest && e.target.closest('a[href]');
        if (!a || e.defaultPrevented) return;
        var href = a.getAttribute('href');
        if (href.charAt(0) === '#' || /^(mailto|tel|javascript):/.test(href)) return;
        if (/^https?:/.test(href)) { a.target = '_blank'; return; }
        e.preventDefault();
        tell({ go: pageFor(href, 'GET'), label: href });
    });
    window.addEventListener('submit', function (e) {
        if (e.defaultPrevented) return;
        e.preventDefault();
        var button = e.submitter;
        var action = (button && button.getAttribute('formaction')) || e.target.getAttribute('action') || '';
        tell({ go: pageFor(action, (e.target.method || 'get').toUpperCase()), label: 'This form' });
    });

    // ---- Picking an element ----------------------------------------------
    var picking = false, box = null, target = null;
    function described(el) {
        var source = el.closest('[data-ref]');
        var text = (el.getAttribute('aria-label') || el.placeholder || el.innerText || el.alt || '').replace(/\s+/g, ' ').trim();
        return {
            tag: el.tagName.toLowerCase(),
            text: text.length > 70 ? text.slice(0, 67) + '...' : text,
            css: (el.id ? '#' + el.id : '') + Array.prototype.slice.call(el.classList, 0, 4).map(function (c) { return '.' + c; }).join(''),
            source: source ? source.getAttribute('data-ref') : null,
            inside: source !== el // drawn by a script inside that element
        };
    }
    function outline(el) {
        target = el;
        if (!box) {
            box = document.createElement('div');
            box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #d6006c;background:rgba(214,0,108,.12);border-radius:3px';
            document.documentElement.appendChild(box);
        }
        var r = el.getBoundingClientRect();
        box.style.left = r.left + 'px'; box.style.top = r.top + 'px';
        box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
        box.style.display = '';
    }
    function setPicking(on) {
        picking = on;
        document.documentElement.style.cursor = on ? 'crosshair' : '';
        if (!on && box) box.style.display = 'none';
    }
    window.addEventListener('message', function (e) {
        if (e.source === parent && e.data && e.data.krefPick !== undefined) setPicking(e.data.krefPick);
    });
    window.addEventListener('mousemove', function (e) {
        if (picking && e.target !== target && e.target.getBoundingClientRect) outline(e.target);
    }, true);
    ['mousedown', 'mouseup', 'pointerdown', 'submit'].forEach(function (type) {
        window.addEventListener(type, function (e) { if (picking) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    });
    window.addEventListener('click', function (e) {
        if (!picking) return;
        e.preventDefault(); e.stopImmediatePropagation();
        outline(e.target);
        tell({ picked: described(e.target) });
    }, true);
    window.addEventListener('keydown', function (e) { if (picking && e.key === 'Escape') tell({ stopPicking: true }); }, true);

    window.addEventListener('load', function () {
        var open = D.open[id];
        if (open) { var el = document.querySelector(open); if (el) {
            // No fade-in, so every build's picture catches it fully open.
            var pop = document.querySelector(el.getAttribute('data-bs-target'));
            if (pop) pop.classList.remove('fade');
            el.click();
        } }
        tell({ ready: true });
    });
})();
