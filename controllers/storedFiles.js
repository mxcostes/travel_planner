const { DeleteObjectCommand } = require('@aws-sdk/client-s3');

// Booking PDFs and receipts live in R2; the database only keeps their keys.
// Deleting or replacing a row leaves its file behind unless it is removed here.

/** Every stored file a trip's bookings and expenses use. Ask before deleting the trip. */
async function tripFiles(db, tripId) {
    const [bookings] = await db.query("SELECT file_name FROM bookings WHERE trip_id = ?", [tripId]);
    const [expenses] = await db.query("SELECT receipt_file FROM expenses WHERE trip_id = ?", [tripId]);
    return [...bookings.map((b) => b.file_name), ...expenses.map((e) => e.receipt_file)].filter(Boolean);
}

/**
 * Remove files that nothing uses any more. Call it after the rows are deleted
 * or changed: a file still on another booking or expense, or on a forwarded
 * email waiting for review, is kept. Never throws, since the user's own change
 * is already saved: a file that can't be removed is logged.
 */
async function removeUnusedFiles({ db, s3 }, files) {
    for (const file of new Set(files.filter(Boolean))) {
        try {
            const [[{ used }]] = await db.query(
                `SELECT EXISTS(SELECT 1 FROM bookings WHERE file_name = ?)
                     OR EXISTS(SELECT 1 FROM expenses WHERE receipt_file = ?)
                     OR EXISTS(SELECT 1 FROM pending_imports WHERE file_name = ? AND status = 'pending') AS used`,
                [file, file, file]
            );
            if (used) continue;
            await s3.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: file }));
        } catch (err) {
            console.error(`❌ Could not remove stored file ${file}:`, err.message);
        }
    }
}

module.exports = { tripFiles, removeUnusedFiles };
