// Asks before a form does something that can't be undone:
// <form data-confirm-delete="its name">, or data-confirm="the whole question".
document.querySelectorAll('[data-confirm-delete], [data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (e) {
        var question = form.getAttribute('data-confirm') ||
            'Delete "' + form.getAttribute('data-confirm-delete') + '"? This can\'t be undone.';
        if (!window.confirm(question)) e.preventDefault();
    });
});
