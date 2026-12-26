// Show/Hide buttons on password fields. data-show-password is the field's id.
// The buttons start hidden, since they do nothing without this script.
document.querySelectorAll('[data-show-password]').forEach((button) => {
    const field = document.getElementById(button.dataset.showPassword);
    const show = (visible) => {
        field.type = visible ? 'text' : 'password';
        button.textContent = visible ? 'Hide' : 'Show';
        button.setAttribute('aria-pressed', String(visible));
    };
    button.hidden = false;
    button.addEventListener('click', () => show(field.type === 'password'));
    // Submit it as a password field, so the browser offers to save it and
    // doesn't remember it as ordinary text.
    field.form.addEventListener('submit', () => show(false));
});
