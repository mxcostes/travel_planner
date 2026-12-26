// Copy buttons: data-copy is the id of the field to copy.
document.querySelectorAll('[data-copy]').forEach((button) => {
    const field = document.getElementById(button.dataset.copy);
    button.addEventListener('click', async () => {
        field.select();
        try {
            await navigator.clipboard.writeText(field.value);
            button.textContent = 'Copied';
        } catch (err) {
            // Not allowed to use the clipboard: the link is selected, ready to copy by hand.
        }
    });
});
