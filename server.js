require('dotenv').config(); // Load environment variables
const express = require('express');
const path = require('path');
const methodOverride = require('method-override');
const bodyParser = require('body-parser');
const session = require('express-session');
const multer = require('multer');
const { securityHeaders, sameOriginWrites } = require('./middleware/security');
const db = require('./config/db');
const { forwardingAddress } = require('./controllers/forwardingAddress');
const { unconfirmedEmail } = require('./controllers/emailVerification');
const { canSendEmail } = require('./config/mailer');

const MySQLStore = require('express-mysql-session')(session);

const app = express();
const PORT = process.env.PORT || 3307;

// Railway (and most PaaS hosts) terminate TLS at a proxy in front of the app,
// so Express needs this to know the original request was HTTPS.
app.set('trust proxy', 1);

// Security headers (CSP, HSTS, no framing by other sites, ...) and the
// cross-site request check; see middleware/security.js.
app.use(securityHeaders);
app.use(sameOriginWrites);

// Reuse the same pool as config/db.js (which already knows how to fall back
// to Railway's MYSQLHOST-style vars) instead of building a second,
// independently-configured connection that can silently drift out of sync.
const sessionStore = new MySQLStore({}, db);

// Session cookies are signed with this secret; a guessable default would let
// anyone forge a login, so production refuses to start without a real one.
if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
    throw new Error('Missing required environment variable: SESSION_SECRET');
}
const sessionSecret = process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex');
  
  app.use(session({
    key: 'kosmos_sid',
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === 'production',
      httpOnly: true,
      // Not sent on cross-site POSTs, so another site can't submit forms as the user.
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24
    }
  }));

// Middleware
// Mailgun's inbound-parse webhook posts as urlencoded (not multipart) when
// the email has no attachments, and fields like body-html/message-headers
// can comfortably exceed body-parser's 100kb default - raise it so those
// forwards aren't rejected with 413 before they reach the route.
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));
app.use(bodyParser.json({ limit: '10mb' }));
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));


// Set EJS as the templating engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
// Cache-busting tag for /css and /js URLs in every view (config/assetVersion.js).
app.locals.assetVersion = require('./config/assetVersion').computeAssetVersion();


const tripsRoutes = require('./routes/trips'); // Routes for trips
const authRoutes = require('./routes/auth');
const emailImportRoutes = require('./routes/emailImport');
const publicRoutes = require('./routes/public');
const inviteRoutes = require('./routes/invites');
const emailVerificationRoutes = require('./routes/emailVerification');
const googleAuthRoutes = require('./routes/googleAuth');
const accountRoutes = require('./routes/account');
const { googleReady } = require('./controllers/googleAuth');





// Set up session (for authentication)
// app.use(session({
//     secret: 'your_secret_key',
//     resave: false,
//     saveUninitialized: true,
//     cookie: { secure: false } // Change to `true` in production with HTTPS
// }));

// Middleware to make GOOGLE_API_KEY available in all views
const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;
const affiliates = require('./config/affiliates');

// User Info Middleware
// ✅ Middleware to make user available globally in all EJS views
app.use((req, res, next) => {
    res.locals.user = req.session.user || { username: "Guest" };
    res.locals.affiliates = affiliates;
    res.locals.currentPath = req.originalUrl.split('?')[0]; // marks where you are in the menus
    res.locals.googleSignIn = googleReady(); // shows the button on the login and sign-up pages
    next();
});

// Count of forwarded emails still waiting for review, for the badge on the
// "Email Import" nav link. Only page loads (GET) by a signed-in user query it.
app.use(async (req, res, next) => {
    res.locals.pendingImportCount = 0;
    const userId = req.session.user && req.session.user.id;
    if (req.method !== 'GET' || !userId) return next();
    try {
        const [[row]] = await db.query(
            "SELECT COUNT(*) AS n FROM pending_imports WHERE user_id = ? AND status = 'pending'",
            [userId]
        );
        res.locals.pendingImportCount = Number(row.n) || 0;
    } catch (err) {
        console.error("⚠️ Could not count pending imports:", err.message);
    }
    next();
});

// Routes
app.use('/trips', tripsRoutes);
app.use('/auth', authRoutes);
app.use('/auth', emailVerificationRoutes);
app.use('/auth', googleAuthRoutes);
app.use('/account', accountRoutes);
app.use('/', publicRoutes);
app.use('/', inviteRoutes);
app.use('/', emailImportRoutes);

// Homepage Route
app.get('/', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.render('public/landing');
    }

    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0]; // 🔥 Ensures YYYY-MM-DD format

    const tripsSql = `
        SELECT t.*, s.role, s.archived_at,
        DATE_FORMAT(t.start_date, '%Y-%m-%d') AS formatted_start_date,
        DATE_FORMAT(t.end_date, '%Y-%m-%d') AS formatted_end_date
        FROM trips t
        JOIN trip_users s ON t.trip_id = s.trip_id
        WHERE s.user_id = ?  --  Ensures we fetch both owned & shared trips
        ORDER BY t.start_date ASC
    `;

    try {
        const [allTrips] = await db.query(tripsSql, [userId]);
        const trips = allTrips.filter(trip => !trip.archived_at);

        // For the reminder to confirm their email (partials/confirm_email.ejs).
        res.locals.confirmResult = req.query.confirm;
        res.locals.unconfirmed = !canSendEmail() ? null : await unconfirmedEmail(db, userId)
            .catch(err => { console.error("⚠️ Could not check the user's email:", err.message); return null; });

        // Never had a trip, own or shared: show how to start instead.
        if (allTrips.length === 0) {
            return res.render('pages/first_visit', { importAddress: await forwardingAddress(db, userId) });
        }

        const pastTrips = [];
        const upcomingTrips = [];
        const unscheduledTrips = [];
        const sharedTrips = [];
        let nextTrip = null;
        let currentTrip = null; // Trip that has started but hasn't ended yet (today falls inside it)

        const seenTripIds = new Set(); // Guard against a trip appearing twice in the date buckets

        trips.forEach(trip => {
            const startDate = trip.formatted_start_date;
            const endDate = trip.formatted_end_date;
            const isShared = trip.role && trip.role !== 'owner'; // Trips someone else owns and shared with this user

            // Shared trips are also listed on their own card ("Shared with me"),
            // on top of being placed in their date bucket below.
            if (isShared && !(endDate && endDate < today)) {
                sharedTrips.push(trip);
            }

            if (seenTripIds.has(trip.trip_id)) return;
            seenTripIds.add(trip.trip_id);

            if (!startDate || !endDate) {
                unscheduledTrips.push(trip);
            } else if (endDate < today) {
                pastTrips.push(trip);
            } else if (startDate < today) {
                // Already started, hasn't ended - this is happening right now,
                // not "upcoming". Keeping it out of upcomingTrips is what keeps
                // that card's count in sync with the /trips/upcoming page below,
                // which only queries start_date >= today.
                if (!currentTrip) {
                    currentTrip = trip;
                }
            } else {
                // startDate >= today
                upcomingTrips.push(trip); // ✅ Push first, then assign nextTrip
                if (!nextTrip) {
                    nextTrip = trip; // ✅ Now nextTrip is guaranteed to be in upcomingTrips
                    const msPerDay = 1000 * 60 * 60 * 24;
                    nextTrip.days_until = Math.round((new Date(startDate) - new Date(today)) / msPerDay);
                }
            }
        });

        // 🔹 Console log trip names within each bucket
        console.log("\n📌 Past Trips:");
        pastTrips.forEach(trip => console.log(`   - ${trip.trip_name}`));

        console.log("\n📌 Upcoming Trips:");
        upcomingTrips.forEach(trip => console.log(`   - ${trip.trip_name}`));

        console.log("\n📌 Unscheduled Trips:");
        unscheduledTrips.forEach(trip => console.log(`   - ${trip.trip_name}`));

        console.log("\n📌 Shared Trips:");
        sharedTrips.forEach(trip => console.log(`   - ${trip.trip_name}`));

        res.render('pages/dashboard', {
            user: req.session.user,
            trips: { pastTrips, upcomingTrips, unscheduledTrips, sharedTrips },
            nextTrip,
            currentTrip,
            archivedCount: allTrips.length - trips.length
        });
    } catch (err) {
        console.error("❌ Failed to fetch trips:", err);
        res.status(500).send("Database error fetching trips.");
    }
});

// Dashboard Route - consider deleting
app.get('/dashboard', async (req, res) => {
    if (!req.session.user || !req.session.user.id) {
        return res.redirect('/auth/login'); // Ensure the user is logged in
    }

    const userId = req.session.user.id;
    const today = new Date().toISOString().split('T')[0]; // 🔥 Ensures YYYY-MM-DD format

    const tripsSql = `
        SELECT distinct t.*,
        DATE_FORMAT(start_date, '%Y-%m-%d') AS formatted_start_date,
        DATE_FORMAT(end_date, '%Y-%m-%d') AS formatted_end_date
         FROM trips t
        join trip_users  s
        on t.trip_id = s.trip_id
        WHERE t.user_id = ? AND s.user_id = t.user_id AND s.archived_at IS NULL
        ORDER BY start_date ASC
    `;

    try {
        const [trips] = await db.query(tripsSql, [userId]);

        const pastTrips = [];
        const upcomingTrips = [];
        const unscheduledTrips = [];
        const sharedTrips = [];
        let nextTrip = null;

        trips.forEach(trip => {
            const startDate = trip.formatted_start_date;
            const endDate = trip.formatted_end_date;

            if (!startDate || !endDate) {
                unscheduledTrips.push(trip);
            } else if (endDate < today) {
                pastTrips.push(trip);
            } else {
                upcomingTrips.push(trip);
                if (!nextTrip) nextTrip = trip; // Assign first upcoming trip
            }
        });

        res.render('pages/dashboard', {
            user: req.session.user,
            trips: { pastTrips, upcomingTrips, unscheduledTrips, sharedTrips },
            nextTrip
        });
    } catch (err) {
        console.error("❌ Failed to fetch trips:", err);
        res.status(500).send("Database error fetching trips.");
    }
});

// The add trip page's short address, linked from the home page and menus.
app.get('/trip_add', (req, res) => res.redirect('/trips/trip_add'));

// Upload and other unhandled errors. Without this, a too-large or wrong-type
// upload falls through to Express's default handler as a bare 500.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);

    if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE'
            ? 'That file is too large. Please upload a file under 10 MB.'
            : 'That upload could not be accepted.';
        return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).send(message);
    }
    if (err.status === 400) {
        return res.status(400).send(err.message);
    }

    console.error('❌ Unhandled error:', err);
    res.status(500).send('Something went wrong.');
});

// Start the Server once any newer tables exist. A failure is logged rather
// than fatal: the pages that use those tables treat them as empty.
require('./config/ensureSchema').ensureSchema(db)
    .catch(err => console.error('⚠️ Schema update failed:', err.message))
    .finally(() => {
        app.listen(PORT, '0.0.0.0', () => {
            console.log(`🚀 Server running at http://localhost:${PORT}`);
        });
    });


