// Add-booking form: transport bookings ask for from/to, others for one location.
(function () {
    var type = document.getElementById('accommodation_type');
    if (!type) return;

    function toggleTransportFields() {
        var isTransport = type.value === 'Transportation';
        document.getElementById('transport_location_group').classList.toggle('d-none', !isTransport);
        document.getElementById('regular_location_group').classList.toggle('d-none', isTransport);
    }

    type.addEventListener('change', toggleTransportFields);
    toggleTransportFields();
})();
