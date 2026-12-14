// Switch the expense breakdown between "by category" and "by date".
document.querySelectorAll('[data-breakdown-view]').forEach(function (button) {
    button.addEventListener('click', function () {
        var view = button.getAttribute('data-breakdown-view');
        document.getElementById('breakdownByCategory').style.display = view === 'byCategory' ? 'block' : 'none';
        document.getElementById('breakdownByDate').style.display = view === 'byDate' ? 'block' : 'none';
    });
});
