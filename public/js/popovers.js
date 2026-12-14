// Click-to-open Bootstrap popovers for activity details. The details are
// whatever the trip's editors (or an imported plan or email) wrote, so they
// are shown as plain text, never as HTML.
document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-bs-toggle="popover"]').forEach(function (el) {
        new bootstrap.Popover(el, {
            trigger: 'click',
            html: false,
            placement: 'right',
            customClass: 'popover-plain-text'
        });
    });
});
