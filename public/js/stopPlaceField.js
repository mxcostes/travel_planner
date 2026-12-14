// Place fields for trip stops (input[data-stop-place]): Google city
// autocomplete when Maps works, a plain text box when it doesn't, and never
// a blank or "undefined" submission.
//
// Google's widget misbehaves when the API key is rejected: it disables the
// field (a disabled field isn't submitted) and, on Enter, can overwrite the
// text with "undefined". So remember what the user typed and put it back.
(function () {
    const fields = Array.from(document.querySelectorAll('input[data-stop-place]'));
    if (!fields.length) return;

    const junk = (value) => !value || !value.trim() || /^(undefined|null)$/i.test(value.trim());

    function restore(field) {
        field.disabled = false;
        field.classList.remove('gm-err-autocomplete');
        field.style.backgroundImage = 'none';
        field.placeholder = field.dataset.placeholder || 'City or town';
        if (junk(field.value) && field.dataset.typed) field.value = field.dataset.typed;
    }

    fields.forEach(function (field) {
        field.dataset.placeholder = field.placeholder;
        field.addEventListener('input', function () {
            if (!junk(field.value)) field.dataset.typed = field.value;
        });

        if (field.form) {
            field.form.addEventListener('submit', function (event) {
                restore(field);
                if (junk(field.value)) {
                    event.preventDefault();
                    field.value = '';
                    field.focus();
                }
            });
        }

        if (window.google && google.maps && google.maps.places) {
            const autocomplete = new google.maps.places.Autocomplete(field, { types: ['(cities)'] });
            autocomplete.addListener('place_changed', function () {
                const place = autocomplete.getPlace() || {};
                // A picked suggestion has a full address; Enter without
                // picking one only has what was typed, if anything.
                field.value = place.formatted_address || field.dataset.typed || '';
                if (place.formatted_address) field.dataset.typed = place.formatted_address;
            });
        }
    });

    // Called by Google when it rejects the API key.
    const previous = window.gm_authFailure;
    window.gm_authFailure = function () {
        if (previous) previous();
        setTimeout(function () { fields.forEach(restore); }, 0);
    };
})();
