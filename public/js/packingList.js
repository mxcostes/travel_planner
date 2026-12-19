// Packing list: tick items off in place, rename one, and keep adding.
(function () {
    var page = document.getElementById('packing-page');
    var base = '/trips/' + encodeURIComponent(page.getAttribute('data-trip-id')) + '/packing_list/';
    var problem = document.getElementById('packing-problem');

    function showCounts() {
        var count = function (within, selector) { return within.querySelectorAll(selector).length; };
        page.querySelectorAll('[data-packing-list]').forEach(function (list) {
            list.querySelector('[data-packed-count]').textContent =
                count(list, '[data-item-id]:checked') + ' of ' + count(list, '[data-item-id]') + ' packed';
        });
        var all = count(page, '[data-item-id]'), packed = count(page, '[data-item-id]:checked');
        if (!all) return;
        document.getElementById('packing-total').textContent = packed === all ? 'All packed' : packed + ' of ' + all + ' packed';
        var bar = document.getElementById('packing-progress');
        bar.setAttribute('aria-valuenow', packed);
        bar.firstElementChild.style.width = (packed / all) * 100 + '%';
    }

    page.querySelectorAll('[data-item-id]').forEach(function (box) {
        box.addEventListener('change', function () {
            var packed = box.checked;
            problem.hidden = true;
            box.disabled = true; // one save at a time, so the last tick wins
            showCounts();
            fetch(base + 'update/' + encodeURIComponent(box.getAttribute('data-item-id')), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ packed: packed })
            }).then(function (response) {
                if (!response.ok) throw new Error('HTTP ' + response.status);
            }).catch(function () {
                box.checked = !packed;
                problem.hidden = false;
                showCounts();
            }).then(function () { box.disabled = false; });
        });
    });

    page.querySelectorAll('[data-rename-form]').forEach(function (form) {
        var row = form.closest('[data-packing-item]');
        var view = row.querySelector('[data-item-view]');
        var name = form.querySelector('[name="item_name"]');
        function show(renaming) {
            form.hidden = !renaming;
            view.classList.toggle('d-none', renaming);
            if (renaming) name.select();
        }
        function cancel() {
            form.reset();
            show(false);
            row.querySelector('[data-bs-toggle="dropdown"]').focus();
        }
        row.querySelector('[data-rename]').addEventListener('click', function () { show(true); });
        form.querySelector('[data-rename-cancel]').addEventListener('click', cancel);
        form.addEventListener('keydown', function (e) { if (e.key === 'Escape') cancel(); });
    });

    // Adding reloads the page; go back to the same box, ready for the next item.
    var KEY = 'kosmos:packing-add';
    page.querySelectorAll('[data-add-item]').forEach(function (form) {
        form.addEventListener('submit', function () {
            try { sessionStorage.setItem(KEY, form.getAttribute('data-add-item')); } catch (e) { /* storage off */ }
        });
    });
    try {
        var added = sessionStorage.getItem(KEY);
        sessionStorage.removeItem(KEY);
        var next = added && page.querySelector('[data-add-item="' + added + '"] [name="item_name"]');
        if (next) next.focus({ preventScroll: true });
    } catch (e) { /* storage off */ }

    // After the Back button the browser may restore older ticks.
    window.addEventListener('pageshow', showCounts);
})();
