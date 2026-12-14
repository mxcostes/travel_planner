// Copy buttons on the email-import page.
document.getElementById('copyAddressBtn').addEventListener('click', function () {
    var input = document.getElementById('importAddress');
    input.select();
    navigator.clipboard.writeText(input.value);
});

var copyScriptBtn = document.getElementById('copyScriptBtn');
if (copyScriptBtn) {
    copyScriptBtn.addEventListener('click', function () {
        navigator.clipboard.writeText(document.getElementById('autoForwardScript').innerText);
    });
}
