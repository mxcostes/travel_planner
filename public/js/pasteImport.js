// Pages where a list is pasted for Claude to read: show that it is under way,
// since it takes a few seconds.
(function () {
    document.querySelectorAll('[data-paste-import]').forEach(function (form) {
        var button = form.querySelector('button[type="submit"]');
        var label = button.textContent;
        form.addEventListener('submit', function () {
            button.disabled = true;
            button.textContent = form.getAttribute('data-paste-import');
        });
        // Coming back with the Back button can bring the page back mid-read.
        window.addEventListener('pageshow', function () {
            button.disabled = false;
            button.textContent = label;
        });
    });
})();
