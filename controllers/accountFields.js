// Checks on what people type into the sign-up and password reset forms.

const USERNAME_MAX = 50;  // users.username
const EMAIL_MAX = 100;    // users.email
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72; // bcrypt ignores everything after this

// A form field as trimmed text. A crafted request can send a list or an
// object instead of text; those count as empty.
const typed = (value) => (typeof value === 'string' ? value.trim() : '');

const isEmail = (email) => email.length <= EMAIL_MAX && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;.]+$/.test(email);

// What is wrong with a new password, or null. Never trimmed: spaces count.
function passwordProblem(password) {
    if (typeof password !== 'string' || !password) return 'Enter a password.';
    if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
    if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) return 'That password is too long. Use 72 characters or fewer.';
    return null;
}

// What is wrong with a (trimmed) username, or null.
function usernameProblem(username) {
    if (!username) return 'Enter a username.';
    if (username.length > USERNAME_MAX) return `Use ${USERNAME_MAX} characters or fewer.`;
    return null;
}

// The sign-up form: cleaned values, and a message for each field that needs
// fixing. errors is empty when the form is fine.
function checkSignup(body) {
    const values = { username: typed(body.username), email: typed(body.email) };
    const errors = {};

    const username = usernameProblem(values.username);
    if (username) errors.username = username;

    if (!values.email) errors.email = 'Enter your email address.';
    else if (!isEmail(values.email)) errors.email = 'Enter a valid email address, like name@example.com.';

    const password = passwordProblem(body.password);
    if (password) errors.password = password;

    return { values, errors };
}

// Which field MySQL's duplicate-entry error is about. The key is named at the
// end of the message: "... for key 'users.email'" (just 'email' before 8.0.19).
function duplicateField(error) {
    const match = /'(?:users\.)?(username|email)'$/.exec(error.sqlMessage || '');
    return match ? match[1] : null;
}

module.exports = { typed, isEmail, usernameProblem, passwordProblem, checkSignup, duplicateField, PASSWORD_MIN };
