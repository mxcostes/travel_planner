// Bookings page: which places a booking's form asks for, the Add menu, and
// checking before a delete.
(function () {
    // Transport asks for from/to, others for one location. A field that holds
    // something always shows, so nothing is saved out of sight.
    document.querySelectorAll('[data-booking-form]').forEach(function (form) {
        var type = form.querySelector('[name="accommodation_type"]');
        function showPlaces() {
            var wanted = type.value === 'Transportation' ? 'transport' : 'stay';
            form.querySelectorAll('[data-place-for]').forEach(function (group) {
                group.hidden = group.getAttribute('data-place-for') !== wanted && !group.querySelector('input').value.trim();
            });
        }
        type.addEventListener('change', showPlaces);
        showPlaces();
    });

    var add = document.getElementById('add-booking');
    if (add) {
        add.addEventListener('shown.bs.modal', function () { document.getElementById('add-booking-vendor_name').focus(); });
        if (add.hasAttribute('data-open-now')) bootstrap.Modal.getOrCreateInstance(add).show();
    }

    var scan = document.querySelector('[data-scan-pdf]');
    if (scan) scan.addEventListener('click', function () {
        document.getElementById('scan-booking').scrollIntoView({ block: 'center' });
        document.getElementById('scan-booking-file').click();
    });

    // A deleted booking can't be brought back.
    document.querySelectorAll('[data-delete-booking]').forEach(function (form) {
        form.addEventListener('submit', function (e) {
            if (!window.confirm('Delete "' + form.getAttribute('data-delete-booking') + '"? This can\'t be undone.')) e.preventDefault();
        });
    });
})();
