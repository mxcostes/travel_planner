const multer = require('multer');

// Used only for the AI-extraction upload path, which needs the raw PDF
// bytes in memory to send to Claude before the file is written to R2.
const fileFilter = (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
        cb(null, true);
    } else {
        cb(Object.assign(new Error('Only PDF files are allowed!'), { status: 400 }), false);
    }
};

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
const uploadMemory = multer({ storage: multer.memoryStorage(), fileFilter: fileFilter, limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

module.exports = uploadMemory;
