// Guide pages' "find activities" box: opens the partner search for the place typed.
(function () {
    var form = document.getElementById('activity-search');
    if (!form) return;
    var template = form.getAttribute('data-link-template');
    form.addEventListener('submit', function (e) {
        e.preventDefault();
        var dest = document.getElementById('activity-destination').value.trim();
        if (!dest || !template) return;
        window.open(template.replace('DESTINATION_TOKEN', encodeURIComponent(dest)), '_blank', 'noopener,noreferrer');
    });
})();
