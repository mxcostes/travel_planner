const multer = require('multer');

// Used only for the AI-extraction upload path, which needs the raw bytes in
// memory to send to Claude before the file is written to R2. Limited to the
// image formats Claude's vision API actually accepts, plus PDF.
const allowedMimeTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const fileFilter = (req, file, cb) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Only PDF, JPEG, PNG, or WEBP files can be scanned!'), false);
    }
};

const uploadReceiptMemory = multer({ storage: multer.memoryStorage(), fileFilter: fileFilter });

module.exports = uploadReceiptMemory;
