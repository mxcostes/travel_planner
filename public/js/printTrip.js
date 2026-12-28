// The printable trip: ticking a box adds that part straight away, and the
// button opens the browser's print window, which can also save a PDF.
(function () {
    var options = document.querySelector('[data-print-options]');
    options.querySelector('[data-print-update]').hidden = true;
    options.addEventListener('change', function () { options.submit(); });
    document.querySelector('[data-print]').addEventListener('click', function () { window.print(); });
})();
