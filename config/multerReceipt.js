const multer = require('multer');
const multerS3 = require('multer-s3');
const s3 = require('./r2');

// Storage config: expense receipts go straight to the R2 bucket
const storage = multerS3({
    s3,
    bucket: process.env.R2_BUCKET,
    key: function (req, file, cb) {
        cb(null, Date.now() + '-' + file.originalname);
    }
});

// File filter: receipts are usually a photo or a PDF
const allowedMimeTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const fileFilter = (req, file, cb) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(Object.assign(new Error('Only PDF or image files are allowed!'), { status: 400 }), false);
    }
};

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const uploadReceipt = multer({ storage: storage, fileFilter: fileFilter, limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

module.exports = uploadReceipt;
