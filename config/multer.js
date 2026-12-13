const multer = require('multer');
const multerS3 = require('multer-s3');
const s3 = require('./r2');

// Storage config: booking PDFs go straight to the R2 bucket
const storage = multerS3({
    s3,
    bucket: process.env.R2_BUCKET,
    key: function (req, file, cb) {
        cb(null, Date.now() + '-' + file.originalname);
    }
});

// File filter: Allow only PDFs
const fileFilter = (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
        cb(null, true);
    } else {
        cb(Object.assign(new Error('Only PDF files are allowed!'), { status: 400 }), false);
    }
};

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const upload = multer({ storage: storage, fileFilter: fileFilter, limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

module.exports = upload;
