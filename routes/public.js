const express = require('express');
const router = express.Router();

const UPDATED = 'November 15, 2026';

// Every public guide, in the order the /guides index lists them. Adding a
// guide here gives it a route and an index entry; also add its URL to
// public/sitemap.xml.
const GUIDES = [
    { slug: 'packing-list', view: 'guide_packing', section: 'planning', updated: UPDATED,
      title: 'The Travel Packing Checklist',
      blurb: 'What to pack for almost any trip, by category, and how to avoid overpacking.' },
    { slug: 'choosing-activities', view: 'guide_activities', section: 'planning', updated: UPDATED,
      title: 'How to Choose Tours and Activities',
      blurb: 'What to book ahead, what to leave open, and what to check before you pay.' },
    { slug: 'itinerary-planning', view: 'guide_itinerary', section: 'planning', updated: 'December 12, 2026',
      title: 'How to Plan a Day-by-Day Itinerary',
      blurb: 'Turn a list of places into realistic days, with one anchor each and room to wander.' },
    { slug: 'walking-tours', view: 'guide_walking_tours', section: 'planning', updated: 'December 12, 2026',
      title: 'Free Walking Tours vs Paid Guided Tours',
      blurb: 'What you get from each, and when paying for a guide is worth it.' },
    { slug: 'day-trips', view: 'guide_day_trips', section: 'planning', updated: 'December 12, 2026',
      title: 'Day Trips: How to Choose One and When to Book',
      blurb: 'The travel time test, tour or independent, and booking without losing your seat.' },
    { slug: 'skip-the-line-tickets', view: 'guide_timed_entry', section: 'planning', updated: 'December 12, 2026',
      title: 'How to Book Skip-the-Line and Timed-Entry Tickets',
      blurb: 'How timed entry works, official sites versus resellers, and getting in on the day.' },
    { slug: 'group-trips', view: 'guide_group_trips', section: 'planning', updated: 'December 12, 2026',
      title: 'Planning a Group Trip',
      blurb: 'Who decides, who books and who pays, without the group chat going in circles.' },
    { slug: 'splitting-costs', view: 'guide_splitting_costs', section: 'planning', updated: 'December 12, 2026',
      title: 'How to Split Travel Costs With Friends',
      blurb: 'Agree the rules, record who paid, handle currencies and settle up in a few transfers.' },
    { slug: 'organising-bookings', view: 'guide_bookings', section: 'planning', updated: 'December 12, 2026',
      title: 'How to Keep All Your Bookings in One Place',
      blurb: 'A simple system for confirmations so every detail is there when you need it.' },
    { slug: 'travel-insurance', view: 'guide_insurance', section: 'planning', updated: 'December 12, 2026',
      title: 'Travel Insurance Basics for Prepaid Trips and Tours',
      blurb: 'What policies typically cover, and the questions to ask before you buy.' },
    { slug: 'lisbon-3-days', view: 'guide_lisbon', section: 'destinations', updated: 'December 12, 2026',
      title: '3 Days in Lisbon',
      blurb: 'Alfama and the castle, Belém, and a day trip to Sintra.' },
    { slug: 'sicily-first-timer', view: 'guide_sicily', section: 'destinations', updated: 'December 12, 2026',
      title: "A First-Timer's Guide to Eastern Sicily",
      blurb: 'Taormina, Mount Etna, Syracuse and the baroque towns in about a week.' }
];

router.get('/privacy', (req, res) => res.render('public/privacy', { updated: 'December 27, 2026' }));
router.get('/terms', (req, res) => res.render('public/terms', { updated: UPDATED }));
router.get('/affiliate-disclosure', (req, res) => res.render('public/affiliate_disclosure', { updated: 'December 27, 2026' }));
router.get('/contact', (req, res) => res.render('public/contact', { contactEmail: process.env.CONTACT_EMAIL || null }));
router.get('/guides', (req, res) => res.render('public/guides', { guides: GUIDES }));

GUIDES.forEach(guide => {
    router.get(`/guides/${guide.slug}`, (req, res) => res.render(`public/${guide.view}`, { updated: guide.updated }));
});

module.exports = router;
