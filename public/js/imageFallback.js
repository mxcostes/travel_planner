// Map thumbnails that fail to load: try data-fallback-src once, then hide the
// image. Replaces inline onerror="" handlers, which the CSP blocks.
(function () {
    function handle(img) {
        var fallback = img.getAttribute('data-fallback-src');
        if (fallback && !img.dataset.fallbackTried) {
            img.dataset.fallbackTried = '1';
            img.src = fallback;
        } else {
            img.style.display = 'none';
        }
    }

    // A page can load this more than once (e.g. through a partial); bind each
    // image only once, or the second handler would hide the fallback.
    document.querySelectorAll('img[data-fallback-src], img[data-hide-on-error]').forEach(function (img) {
        if (img.dataset.fallbackBound) return;
        img.dataset.fallbackBound = '1';
        img.addEventListener('error', function () { handle(img); });
        // Already failed before this script ran.
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) handle(img);
    });
})();
