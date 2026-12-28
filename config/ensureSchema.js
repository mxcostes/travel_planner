const { backfillOrigins } = require('../controllers/origins');

// Tables added after schema.sql was dumped. Each statement is idempotent, so
// this runs on every boot and brings a fresh or older database up to date
// (including the deployed one) without a separate migration step.
const STATEMENTS = [
    // The places a trip actually visits, in order. Affiliate links and Viator
    // cards pick their destination from these rather than the trip's
    // start/end locations (see controllers/destinations.js).
    `CREATE TABLE IF NOT EXISTS trip_stops (
        stop_id int NOT NULL AUTO_INCREMENT,
        trip_id int NOT NULL,
        place varchar(255) NOT NULL,
        arrive_date date DEFAULT NULL,
        leave_date date DEFAULT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (stop_id),
        KEY trip_id (trip_id),
        CONSTRAINT trip_stops_ibfk_1 FOREIGN KEY (trip_id) REFERENCES trips (trip_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    // Password reset links that have been emailed and not used yet. Only a hash
    // of each link's token is kept (see controllers/passwordReset.js).
    `CREATE TABLE IF NOT EXISTS password_resets (
        token_hash char(64) NOT NULL,
        user_id int NOT NULL,
        expires_at datetime NOT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (token_hash),
        KEY user_id (user_id),
        CONSTRAINT password_resets_user_fk FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    // Links that confirm an account's email address. email is the address the
    // link was sent to (see controllers/emailVerification.js).
    `CREATE TABLE IF NOT EXISTS email_verifications (
        token_hash char(64) NOT NULL,
        user_id int NOT NULL,
        email varchar(100) NOT NULL,
        expires_at datetime NOT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (token_hash),
        KEY user_id (user_id),
        CONSTRAINT email_verifications_user_fk FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    // People invited to a trip who haven't joined yet, one row per address.
    // Joining removes the row (see controllers/tripInvites.js).
    `CREATE TABLE IF NOT EXISTS trip_invites (
        invite_id int NOT NULL AUTO_INCREMENT,
        trip_id int NOT NULL,
        email varchar(100) NOT NULL,
        role enum('editor','viewer') NOT NULL DEFAULT 'viewer',
        hide_expenses tinyint(1) NOT NULL DEFAULT 0,
        token_hash char(64) NOT NULL,
        invited_by int NOT NULL,
        expires_at datetime NOT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (invite_id),
        UNIQUE KEY trip_email (trip_id, email),
        UNIQUE KEY token_hash (token_hash),
        KEY invited_by (invited_by),
        CONSTRAINT trip_invites_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (trip_id) ON DELETE CASCADE,
        CONSTRAINT trip_invites_user_fk FOREIGN KEY (invited_by) REFERENCES users (user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    // What people on a trip have paid each other to settle its costs, and the
    // share of someone who was all square when they left
    // (controllers/tripPayments.js). A deleted account leaves NULL, so the
    // others' sums still add up.
    `CREATE TABLE IF NOT EXISTS trip_payments (
        payment_id int NOT NULL AUTO_INCREMENT,
        trip_id int NOT NULL,
        from_user_id int DEFAULT NULL,
        to_user_id int DEFAULT NULL,
        amount decimal(12,2) NOT NULL,
        currency char(3) NOT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (payment_id),
        KEY trip_id (trip_id),
        KEY from_user_id (from_user_id),
        KEY to_user_id (to_user_id),
        CONSTRAINT trip_payments_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (trip_id) ON DELETE CASCADE,
        CONSTRAINT trip_payments_from_fk FOREIGN KEY (from_user_id) REFERENCES users (user_id) ON DELETE SET NULL,
        CONSTRAINT trip_payments_to_fk FOREIGN KEY (to_user_id) REFERENCES users (user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    `CREATE TABLE IF NOT EXISTS trip_kept_shares (
        share_id int NOT NULL AUTO_INCREMENT,
        trip_id int NOT NULL,
        user_id int DEFAULT NULL,
        currency char(3) NOT NULL,
        amount decimal(14,4) NOT NULL,
        PRIMARY KEY (share_id),
        KEY trip_id (trip_id),
        KEY user_id (user_id),
        CONSTRAINT trip_kept_shares_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (trip_id) ON DELETE CASCADE,
        CONSTRAINT trip_kept_shares_user_fk FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`,
    // Days set apart from the trip's own trips.lodging_trips, below
    // (controllers/lodgingSegments.js showsLodgingTrips).
    `CREATE TABLE IF NOT EXISTS trip_lodging_days (
        trip_id int NOT NULL,
        day date NOT NULL,
        shown tinyint(1) NOT NULL,
        PRIMARY KEY (trip_id, day),
        CONSTRAINT trip_lodging_days_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (trip_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
];

// Columns added to tables that schema.sql already creates. MySQL has no
// ADD COLUMN IF NOT EXISTS, so each one is checked in information_schema first.
const COLUMNS = [
    // When the user showed that their email address is theirs. NULL until
    // then, including for accounts from before this was asked.
    {
        table: 'users',
        column: 'email_verified_at',
        alter: `ALTER TABLE users ADD COLUMN email_verified_at datetime DEFAULT NULL`
    },
    // Google's permanent id for the user's Google account, once they have used
    // it to sign in (controllers/googleAuth.js). Someone who signed up that
    // way has no password.
    {
        table: 'users',
        column: 'google_sub',
        alter: `ALTER TABLE users
            ADD COLUMN google_sub varchar(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
            ADD UNIQUE KEY google_sub (google_sub),
            MODIFY password_hash varchar(255) DEFAULT NULL`
    },
    // Who a packing-list item belongs to. NULL is a shared ("group gear") item
    // every trip member sees; a user id is that person's own item, which only
    // they see. Existing rows stay NULL, so nothing already listed disappears.
    {
        table: 'packing_list',
        column: 'user_id',
        alter: `ALTER TABLE packing_list
            ADD COLUMN user_id int DEFAULT NULL,
            ADD KEY packing_list_user_id (user_id),
            ADD CONSTRAINT packing_list_user_fk FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE`
    },
    // An unscheduled trip (no start/end date) may still know how many days it
    // lasts. NULL for scheduled trips, whose dates give the length.
    {
        table: 'trips',
        column: 'trip_length',
        alter: `ALTER TABLE trips ADD COLUMN trip_length smallint DEFAULT NULL`
    },
    // An unscheduled trip files its itinerary by day (1 = first day) rather
    // than by date. When the trip gets dates, day N becomes start_date + N - 1
    // and this goes back to NULL (see controllers/tripSchedule.js).
    {
        table: 'itinerary',
        column: 'day_number',
        alter: `ALTER TABLE itinerary ADD COLUMN day_number smallint DEFAULT NULL`
    },
    // Where an itinerary item is, for the day map (public/js/dayMap.js): from
    // the Places suggestion picked on the form, or looked up once by the map
    // and saved back. NULL until then; location stays the text shown.
    {
        table: 'itinerary',
        column: 'lat',
        alter: `ALTER TABLE itinerary
            ADD COLUMN lat decimal(9,6) DEFAULT NULL,
            ADD COLUMN lng decimal(9,6) DEFAULT NULL,
            ADD COLUMN place_id varchar(255) DEFAULT NULL`
    },
    // Whether "Plan this day" may move an itinerary item: 1 locked, 0 flexible,
    // NULL not decided, which means locked when it has a start time and
    // flexible when it doesn't (see controllers/dayPlan.js). So existing rows
    // need no change. To undo: remove this entry, then
    // ALTER TABLE itinerary DROP COLUMN time_locked.
    {
        table: 'itinerary',
        column: 'time_locked',
        alter: `ALTER TABLE itinerary ADD COLUMN time_locked tinyint(1) DEFAULT NULL`
    },
    // Stops of an unscheduled trip, by day: arrive on day N, leave the
    // morning of day M (NULL = until the next stop). Mapped onto dates the same
    // way as itinerary.day_number when the trip gets dates.
    {
        table: 'trip_stops',
        column: 'arrive_day',
        alter: `ALTER TABLE trip_stops ADD COLUMN arrive_day smallint DEFAULT NULL, ADD COLUMN leave_day smallint DEFAULT NULL`
    },
    // A booking's confirmation number / reference, editable like any other
    // field. Bookings read from a document had it only inside extracted_data,
    // so those are copied over once, when the column is added.
    {
        table: 'bookings',
        column: 'confirmation_number',
        alter: `ALTER TABLE bookings ADD COLUMN confirmation_number varchar(100) DEFAULT NULL`,
        after: `UPDATE bookings
            SET confirmation_number = LEFT(JSON_UNQUOTE(JSON_EXTRACT(extracted_data, '$.booking.confirmation_number')), 100)
            WHERE confirmation_number IS NULL
              AND JSON_TYPE(JSON_EXTRACT(extracted_data, '$.booking.confirmation_number')) = 'STRING'`
    },
    // Where a booking is, for its pin on the day map: looked up once by the map
    // (public/js/dayMap.js) and saved back. located_for is the address that was
    // looked up; once the booking's address is different the rest is out of
    // date and it is looked up again (see controllers/dayMap.js mapBookings).
    {
        table: 'bookings',
        column: 'located_for',
        alter: `ALTER TABLE bookings
            ADD COLUMN lat decimal(9,6) DEFAULT NULL,
            ADD COLUMN lng decimal(9,6) DEFAULT NULL,
            ADD COLUMN place_id varchar(255) DEFAULT NULL,
            ADD COLUMN located_for varchar(255) DEFAULT NULL`
    },
    // When this person archived the trip, which takes it off their own lists
    // only: everyone else on the trip still sees it. NULL = not archived.
    {
        table: 'trip_users',
        column: 'archived_at',
        alter: `ALTER TABLE trip_users ADD COLUMN archived_at datetime DEFAULT NULL`
    },
    // Whether the trip's days start by leaving the lodging and end by going back
    // to it (controllers/lodgingSegments.js addLodgingTrips), except those in
    // trip_lodging_days. Off unless chosen.
    {
        table: 'trips',
        column: 'lodging_trips',
        alter: `ALTER TABLE trips ADD COLUMN lodging_trips tinyint(1) NOT NULL DEFAULT 0`
    },
    // A forwarded email's subject: original_name is the PDF's when it has one.
    {
        table: 'pending_imports',
        column: 'subject',
        alter: `ALTER TABLE pending_imports ADD COLUMN subject varchar(255) DEFAULT NULL`
    },
    // Where an itinerary item or expense came from (controllers/origins.js).
    // booking_id has no foreign key on purpose: a deleted booking's items
    // stay, and still say they came from one.
    {
        table: 'itinerary',
        column: 'created_via',
        alter: `ALTER TABLE itinerary ADD COLUMN created_via varchar(20) DEFAULT NULL, ADD COLUMN booking_id int DEFAULT NULL`
    },
    {
        table: 'expenses',
        column: 'created_via',
        alter: `ALTER TABLE expenses ADD COLUMN created_via varchar(20) DEFAULT NULL, ADD COLUMN booking_id int DEFAULT NULL`
    },
    // A booking's details (controllers/bookingDetails.js), how it was added and
    // the last document that updated it (controllers/origins.js). Last, as
    // filling in the bookings already saved needs the columns above.
    {
        table: 'bookings',
        column: 'created_via',
        alter: `ALTER TABLE bookings
            ADD COLUMN start_time time DEFAULT NULL,
            ADD COLUMN end_time time DEFAULT NULL,
            ADD COLUMN travel_number varchar(50) DEFAULT NULL,
            ADD COLUMN phone varchar(50) DEFAULT NULL,
            ADD COLUMN notes text DEFAULT NULL,
            ADD COLUMN created_via varchar(20) DEFAULT NULL,
            ADD COLUMN source_name varchar(255) DEFAULT NULL,
            ADD COLUMN source_sender varchar(255) DEFAULT NULL,
            ADD COLUMN added_by int DEFAULT NULL,
            ADD COLUMN updated_via varchar(20) DEFAULT NULL,
            ADD COLUMN updated_source_name varchar(255) DEFAULT NULL,
            ADD COLUMN updated_from_at datetime DEFAULT NULL`,
        after: backfillOrigins
    }
];

async function ensureSchema(db) {
    for (const sql of STATEMENTS) {
        await db.query(sql);
    }
    for (const { table, column, alter, after } of COLUMNS) {
        const [[found]] = await db.query(
            "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
            [table, column]
        );
        if (!found.n) {
            await db.query(alter);
            if (after) await (typeof after === 'function' ? after(db) : db.query(after));
        }
    }
}

module.exports = { ensureSchema };
