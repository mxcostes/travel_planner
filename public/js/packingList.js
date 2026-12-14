// Packing list: tick items off, and show/hide each item's rename form.
(function () {
    var list = document.querySelector('.packing-list-items[data-trip-id]');
    var tripId = list && list.getAttribute('data-trip-id');

    document.querySelectorAll('.item-checkbox').forEach(function (checkbox) {
        checkbox.addEventListener('change', function () {
            var itemId = this.getAttribute('data-item-id');
            fetch('/trips/' + encodeURIComponent(tripId) + '/packing_list/update/' + encodeURIComponent(itemId), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ packed: this.checked })
            })
                .then(function (response) { return response.json(); })
                .then(function () { location.reload(); }) // Reload page to reflect progress
                .catch(function (err) { console.error('❌ Error updating item:', err); });
        });
    });

    document.querySelectorAll('[data-toggle-edit]').forEach(function (button) {
        button.addEventListener('click', function () {
            var itemId = button.getAttribute('data-toggle-edit');
            document.getElementById('display-name-' + itemId).classList.toggle('d-none');
            document.getElementById('edit-form-' + itemId).classList.toggle('d-none');
        });
    });
})();
