// Edit trip: the trip's details and its stops save separately, and saving a
// stop reloads the page, so ask before that loses changed details.
(function () {
    var details = document.getElementById('edit-trip-form');

    function changed() {
        return Array.prototype.some.call(details.elements, function (field) {
            if (field.disabled || !field.name) return false;
            return field.type === 'checkbox' ? field.checked !== field.defaultChecked : field.value !== field.defaultValue;
        });
    }

    // Before the other scripts' own submit handlers, so "no" stops them too.
    document.getElementById('stops').addEventListener('submit', function (e) {
        if (!changed()) return;
        if (window.confirm('Your changes to the trip details aren\'t saved yet and will be lost. Continue anyway?')) return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
})();
