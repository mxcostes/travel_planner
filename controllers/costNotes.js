// A booking's notes often include what it cost ("Total price: 480 EUR"). For
// someone whose access to the trip's expenses is off, those lines are left out
// of what they see, and kept when they save the booking. It works by line, and
// leans towards hiding: a line that only might be about money is hidden too.

const CODES = 'USD|EUR|GBP|JPY|CAD|AUD|CHF|CNY|INR|MXN|KRW|SGD|NZD|THB|HKD|SEK|NOK|DKK|ISK|PLN|CZK|HUF|TRY|ZAR|BRL|ARS|CLP|COP|PEN|ILS|AED|SAR|EGP|MAD|IDR|MYR|PHP|VND|TWD';
const NAMES = 'euros?|dollars?|pounds?|yen|francs?|pesos?|kr|kronor|kroner';
const MONEY = [
    /\p{Sc}\s?\d|\d\s?\p{Sc}/u,
    new RegExp(`\\b(${CODES})\\s?\\d|\\d\\s?(${CODES})\\b`, 'i'),
    new RegExp(`\\d\\s?(${NAMES})\\b|\\bkr\\.?\\s?\\d`, 'i'),
    // "Total: 480", but not "Total guests: 2".
    /\b(total(?!\s+(guests?|travell?ers?|passengers?|people|nights?|bags?))|price|cost|fare|paid|amount|deposit|balance|fees?|rate|tax(es)?|charged?)\b[^\d\n]{0,30}\d/i
];
const isCost = (line) => MONEY.some((pattern) => pattern.test(line));
const linesOf = (notes) => String(notes || '').split(/\r?\n/);

/** A booking as someone who can't see expenses gets it. costsHidden says lines were left out. */
function withoutCosts(booking) {
    const lines = linesOf(booking.notes);
    const shown = lines.filter((line) => !isCost(line));
    return { ...booking, notes: shown.join('\n').trim() || null, costsHidden: shown.length < lines.length };
}

/** Notes saved by someone who couldn't see the cost lines, with those lines put back. */
function keepCosts(notes, savedNotes) {
    const kept = linesOf(savedNotes).filter((line) => isCost(line) && !linesOf(notes).includes(line));
    return [notes, ...kept].filter(Boolean).join('\n') || null;
}

module.exports = { withoutCosts, keepCosts };
