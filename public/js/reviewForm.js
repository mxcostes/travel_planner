// Shared by the import review pages (importReview.js, emailImportReview.js),
// whose fields are folded away behind Edit.
(function () {
    window.ReviewForm = {
        // "2027-03-16" -> "Tue, Mar 16", like itineraryView.dateText; not a date -> ''.
        dateText: function (ymd) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
            return new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
        },

        // The browser can't point at a field that is folded away: open it first.
        openFoldsOnError: function (form) {
            form.addEventListener('invalid', function (e) {
                var fold = e.target.closest('.collapse:not(.show)');
                if (!fold) return;
                e.preventDefault();
                fold.addEventListener('shown.bs.collapse', function () { e.target.reportValidity(); }, { once: true });
                bootstrap.Collapse.getOrCreateInstance(fold, { toggle: false }).show();
            }, true);
        }
    };
})();
