// Receipt review page: the Save button says whether it updates the saved
// expense, and a receipt picture that can't load leaves just its link.
(function () {
    var form = document.getElementById('receipt-review-form');
    var save = form.querySelector('[data-save]');
    var picture = document.querySelector('[data-receipt-picture]');

    function refreshSave() {
        var picked = form.querySelector('input[name="duplicate_action"]:checked');
        save.textContent = picked && picked.value !== 'add' ? 'Update the saved expense' : 'Save expense';
    }

    form.addEventListener('change', refreshSave);
    window.addEventListener('pageshow', refreshSave);
    refreshSave();

    if (picture) {
        var hide = function () { picture.hidden = true; };
        picture.addEventListener('error', hide);
        if (picture.complete && !picture.naturalWidth) hide();
    }
})();
