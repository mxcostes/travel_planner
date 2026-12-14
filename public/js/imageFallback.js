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

    document.querySelectorAll('img[data-fallback-src], img[data-hide-on-error]').forEach(function (img) {
        img.addEventListener('error', function () { handle(img); });
        // Already failed before this script ran.
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) handle(img);
    });
})();
