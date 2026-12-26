const axios = require('axios');

// Outgoing email, through Mailgun's API. Needs MAILGUN_API_KEY (a sending key)
// and MAILGUN_DOMAIN (a domain verified for sending). Optional: MAIL_FROM, and
// MAILGUN_API_URL=https://api.eu.mailgun.net for an EU account.
const isProduction = () => process.env.NODE_ENV === 'production';
const mailgunReady = () => Boolean(process.env.MAILGUN_API_KEY && process.env.MAILGUN_DOMAIN);

// Where links in emails point. Never taken from the request: its Host header
// can be forged, which would send someone's reset link to another site.
function appUrl() {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
    if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
    return isProduction() ? null : `http://localhost:${process.env.PORT || 3307}`;
}

// Without Mailgun, development prints emails to the console instead.
const canSendEmail = () => Boolean(appUrl()) && (mailgunReady() || !isProduction());

async function sendEmail({ to, subject, text }) {
    if (!mailgunReady()) {
        if (isProduction()) throw new Error('Outgoing email is not set up');
        console.log(`\n📧 Email not sent (no MAILGUN_API_KEY / MAILGUN_DOMAIN)\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
        return;
    }

    const domain = process.env.MAILGUN_DOMAIN;
    const base = (process.env.MAILGUN_API_URL || 'https://api.mailgun.net').replace(/\/+$/, '');
    try {
        await axios.post(`${base}/v3/${domain}/messages`, new URLSearchParams({
            from: process.env.MAIL_FROM || `Kosmos <no-reply@${domain}>`,
            to, subject, text,
            // Click tracking would send reset links through a redirect.
            'o:tracking': 'no'
        }), { auth: { username: 'api', password: process.env.MAILGUN_API_KEY }, timeout: 15000 });
    } catch (err) {
        // axios errors carry the whole request, API key and link included.
        const reason = err.response ? `${err.response.status} ${JSON.stringify(err.response.data)}`.slice(0, 300) : err.code || 'no response';
        throw new Error(`Mailgun refused the email: ${reason}`);
    }
}

module.exports = { appUrl, canSendEmail, sendEmail };
