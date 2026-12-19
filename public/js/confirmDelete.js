// Asks before a form deletes something that can't be brought back:
// <form data-confirm-delete="its name">.
document.querySelectorAll('[data-confirm-delete]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
        if (!window.confirm('Delete "' + form.getAttribute('data-confirm-delete') + '"? This can\'t be undone.')) e.preventDefault();
    });
});
