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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`
];

async function ensureSchema(db) {
    for (const sql of STATEMENTS) {
        await db.query(sql);
    }
}

module.exports = { ensureSchema };
