// Expenses page: start typing as soon as the New expense pop-up opens. The
// receipt scan page links here with ?add=1 to open it straight away.
(function () {
    var add = document.getElementById('add-expense');
    add.addEventListener('shown.bs.modal', function () { document.getElementById('add-expense-description').focus(); });
    if (new URLSearchParams(location.search).has('add')) bootstrap.Modal.getOrCreateInstance(add).show();
})();
