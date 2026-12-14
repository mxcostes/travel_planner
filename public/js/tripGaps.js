// "Missing lodging/transport" notices: dismissing one hides it for this trip
// (remembered in localStorage). Sits right after the partial's root element.
(function () {
    var root = document.currentScript.previousElementSibling;
    var key = 'kosmos.dismissedGaps.' + root.dataset.tripId;
    var dismissed;
    try { dismissed = JSON.parse(localStorage.getItem(key)) || []; } catch (e) { dismissed = []; }
    var refresh = function () {
        var visible = 0;
        root.querySelectorAll('.trip-gap').forEach(function (el) {
            var hide = dismissed.indexOf(el.dataset.gapId) !== -1;
            el.classList.toggle('d-none', hide);
            if (!hide) visible++;
        });
        var container = root.closest('[data-trip-gaps-container]');
        if (container) container.classList.toggle('d-none', visible === 0);
    };
    root.addEventListener('click', function (e) {
        if (!e.target.classList.contains('trip-gap-dismiss')) return;
        dismissed.push(e.target.closest('.trip-gap').dataset.gapId);
        try { localStorage.setItem(key, JSON.stringify(dismissed)); } catch (err) {}
        refresh();
    });
    refresh();
})();
