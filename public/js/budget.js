// Expenses page: start typing as soon as the New expense pop-up opens.
(function () {
    var add = document.getElementById('add-expense');
    add.addEventListener('shown.bs.modal', function () { document.getElementById('add-expense-description').focus(); });
})();
