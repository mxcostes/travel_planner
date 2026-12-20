// A booking form's two times, named for its type (views/partials/booking_fields.ejs).
(function () {
    var NAMES = { Transportation: ['Departs', 'Arrives'], Lodging: ['Check-in time', 'Check-out time'] };
    document.querySelectorAll('select[name="accommodation_type"]').forEach(function (type) {
        function rename() {
            var names = NAMES[type.value] || ['Start time', 'End time'];
            type.form.querySelector('[data-time-label="start"]').textContent = names[0];
            type.form.querySelector('[data-time-label="end"]').textContent = names[1];
        }
        type.addEventListener('change', rename);
        window.addEventListener('pageshow', rename);
        rename();
    });
})();
