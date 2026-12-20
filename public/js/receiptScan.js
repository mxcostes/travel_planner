// Receipt upload forms (scan page, and the card on the expenses page): show
// the chosen photo, and that a scan is under way, since it takes a few seconds.
(function () {
    document.querySelectorAll('[data-receipt-scan]').forEach(function (form) {
        var input = form.querySelector('input[type="file"]');
        var button = form.querySelector('button[type="submit"]');
        var preview = form.querySelector('[data-preview]');
        var label = button.textContent;

        function showPreview() {
            if (!preview) return;
            if (preview.src) URL.revokeObjectURL(preview.src);
            var file = input.files[0];
            preview.hidden = !(file && /^image\//.test(file.type));
            if (preview.hidden) preview.removeAttribute('src');
            else preview.src = URL.createObjectURL(file);
        }

        input.addEventListener('change', showPreview);
        form.addEventListener('submit', function () {
            button.disabled = true;
            button.textContent = 'Reading the receipt...';
        });
        // Coming back with the Back button can bring the page back mid-scan.
        window.addEventListener('pageshow', function () {
            button.disabled = false;
            button.textContent = label;
            showPreview();
        });
    });
})();
