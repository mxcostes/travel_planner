// Every page in the design reference: id, name, request, and who is signed in.
// Add a line here when the app gains a page or a state worth seeing.
const fs = require('fs');
const path = require('path');
const routes = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'public.js'), 'utf8');
const guides = [...routes.matchAll(/slug: '([^']+)', view: '([^']+)'[\s\S]*?title: (?:'([^']+)'|"([^"]+)")/g)]
    .map(([, slug, view, a, b]) => ({ id: `guide-${slug}`, name: a || b, url: `/guides/${slug}`, view: `public/${view}`, as: null }));

const T = '/trips/1';
const upload = (type, field) => ({ file: { field, name: type === 'application/pdf' ? 'tap-eticket.pdf' : 'market-hall.png', type } });

module.exports = [
    { group: 'Public and sign-in', pages: [
        { id: 'landing', name: 'Landing', url: '/', view: 'public/landing', as: null },
        { id: 'login', name: 'Log in', url: '/auth/login', view: 'auth/login', as: null },
        { id: 'login-error', name: 'Log in, wrong password', url: '/auth/login', view: 'auth/login', as: null, form: { email: 'maya@example.com', password: 'nope' } },
        { id: 'signup', name: 'Sign up', url: '/auth/signup', view: 'auth/signup', as: null },
        { id: 'signup-errors', name: 'Sign up, with mistakes', url: '/auth/signup', view: 'auth/signup', as: null, form: { username: 'maya', email: 'maya@example', password: 'short' } },
        { id: 'forgot-password', name: 'Forgot password', url: '/auth/forgot-password', view: 'auth/forgot_password', as: null },
        { id: 'forgot-password-sent', name: 'Forgot password, link sent', url: '/auth/forgot-password', view: 'auth/forgot_password', as: null, form: { email: 'someone@example.com' } },
        { id: 'reset-password-expired', name: 'Reset password, expired link', url: '/auth/reset-password', view: 'auth/reset_password', as: null },
        { id: 'verify-email', name: 'Confirm email', url: '/auth/verify-email?token=sample-email-link-0000000000000000000000000', view: 'auth/verify_email', as: null },
        { id: 'verify-email-expired', name: 'Confirm email, expired link', url: '/auth/verify-email', view: 'auth/verify_email', as: null },
        { id: 'change-email', name: 'Change email', url: '/auth/change-email', view: 'auth/change_email', as: 'newcomer' },
        { id: 'invite', name: 'Trip invite', url: '/invite?token=sample-invite-link-000000000000000000000000', view: 'public/invite', as: null },
        { id: 'invite-join', name: 'Trip invite, logged in', url: '/invite?token=sample-invite-link-000000000000000000000000', view: 'public/invite', as: 'newcomer' },
        { id: 'invite-expired', name: 'Trip invite, expired', url: '/invite', view: 'public/invite', as: null },
        { id: 'contact', name: 'Contact', url: '/contact', view: 'public/contact', as: null },
        { id: 'help', name: 'Help, logged in', url: '/contact', view: 'public/contact' },
        { id: 'privacy', name: 'Privacy', url: '/privacy', view: 'public/privacy', as: null },
        { id: 'terms', name: 'Terms', url: '/terms', view: 'public/terms', as: null },
        { id: 'affiliate-disclosure', name: 'Affiliate disclosure', url: '/affiliate-disclosure', view: 'public/affiliate_disclosure', as: null }
    ] },
    { group: 'Home and trip lists', pages: [
        { id: 'dashboard', name: 'Home, next trip', url: '/', view: 'pages/dashboard' },
        { id: 'dashboard-current', name: 'Home, trip under way', url: '/', view: 'pages/dashboard', as: 'robin' },
        { id: 'dashboard-new', name: 'Home, new account', url: '/', view: 'pages/first_visit', as: 'newcomer' },
        { id: 'account', name: 'Account', url: '/account', view: 'pages/account' },
        { id: 'account-unconfirmed', name: 'Account, email not confirmed', url: '/account', view: 'pages/account', as: 'newcomer' },
        { id: 'delete-account', name: 'Delete account', url: '/account/delete', view: 'pages/delete_account' },
        { id: 'upcoming', name: 'Upcoming trips', url: '/trips/upcoming', view: 'pages/upcoming_trips' },
        { id: 'past', name: 'Past trips', url: '/trips/past', view: 'pages/past_trips' },
        { id: 'unscheduled', name: 'Unscheduled trips', url: '/trips/unscheduled', view: 'pages/unscheduled_trips' },
        { id: 'shared', name: 'Shared trips', url: '/trips/shared', view: 'pages/shared_trips' },
        { id: 'archived', name: 'Archived trips', url: '/trips/archived', view: 'pages/archived_trips' },
        { id: 'trip-add', name: 'Add trip', url: '/trips/trip_add', view: 'pages/trip_add' },
        { id: 'trip-add-plan', name: 'Add trip, then paste a plan', url: '/trips/trip_add?next=plan', view: 'pages/trip_add', as: 'newcomer' }
    ] },
    { group: 'Trip', pages: [
        { id: 'trip', name: 'Trip dashboard', url: T, view: 'pages/trip_dashboard' },
        { id: 'trip-viewer', name: 'Trip dashboard, seen by a viewer', url: T, view: 'pages/trip_dashboard', as: 'robin' },
        { id: 'trip-archived', name: 'Trip dashboard, archived', url: '/trips/8', view: 'pages/trip_dashboard' },
        { id: 'trip-edit', name: 'Edit trip', url: `${T}/edit`, view: 'pages/edit_trip' },
        { id: 'trip-edit-unscheduled', name: 'Edit trip, no dates', url: '/trips/3/edit', view: 'pages/edit_trip' },
        { id: 'activities', name: 'Activities', url: `${T}/activities`, view: 'pages/activities' }
    ] },
    { group: 'Itinerary', pages: [
        { id: 'itinerary', name: 'Day with plans', url: `${T}/itinerary?date=2027-03-14`, view: 'pages/itinerary' },
        { id: 'itinerary-empty', name: 'Empty day', url: `${T}/itinerary?date=2027-03-16`, view: 'pages/itinerary' },
        { id: 'itinerary-edit', name: 'Editing an activity', url: `${T}/itinerary?edit=3&date=2027-03-14`, view: 'pages/itinerary' },
        { id: 'itinerary-unscheduled', name: 'Trip with no dates', url: '/trips/3/itinerary?day=2', view: 'pages/itinerary' },
        { id: 'itinerary-viewer', name: 'Seen by a viewer', url: `${T}/itinerary?date=2027-03-14`, view: 'pages/itinerary', as: 'robin' },
        { id: 'itinerary-plan-day', name: 'Reorder and plan', url: `${T}/itinerary?date=2027-03-14`, view: 'pages/itinerary', open: '#day-plan-open' },
        { id: 'itinerary-add', name: 'Add activity, pop-up', url: `${T}/itinerary?date=2027-03-14`, view: 'pages/itinerary', open: '[data-bs-target="#add-activity-modal"]' },
        { id: 'calendar', name: 'Whole trip', url: `${T}/calendar_itinerary`, view: 'pages/calendar_itinerary' },
        { id: 'trip-print', name: 'Print or save as PDF', url: `${T}/print?packing=1&costs=1`, view: 'pages/trip_print' },
        { id: 'itinerary-import', name: 'Import', url: `${T}/itinerary/import`, view: 'pages/itinerary_import' },
        { id: 'itinerary-import-review', name: 'Import review', url: `${T}/itinerary/import`, view: 'pages/itinerary_import_review', form: { planText: 'sample plan' } },
        { id: 'duplicate-activity', name: 'Duplicate activity', url: `${T}/itinerary/add`, view: 'pages/duplicate_confirm',
          form: { activity_type: 'Activity', activity_name: 'São Jorge Castle', activity_date: '2027-03-14', start_time: '10:30', location: 'Castelo de São Jorge, Lisbon, Portugal' } }
    ] },
    { group: 'Bookings', pages: [
        { id: 'bookings', name: 'Bookings', url: `${T}/bookings`, view: 'pages/bookings' },
        { id: 'bookings-edit', name: 'Editing a booking', url: `${T}/bookings?edit=2`, view: 'pages/bookings' },
        { id: 'bookings-add', name: 'New booking, pop-up', url: `${T}/bookings`, view: 'pages/bookings', open: '[data-bs-target="#add-booking"]' },
        { id: 'bookings-viewer', name: 'Seen by a viewer', url: `${T}/bookings`, view: 'pages/bookings', as: 'robin' },
        { id: 'bookings-help', name: 'Bookings help, pop-up', url: `${T}/bookings`, view: 'pages/bookings', open: '[data-bs-target="#bookingsHelpModal"]' },
        { id: 'booking-review', name: 'Document review', url: `${T}/bookings/extract`, view: 'pages/booking_review', ...upload('application/pdf', 'bookingFile') },
        { id: 'booking-extras', name: 'Extras review', url: `${T}/bookings/1/review-extras`, view: 'pages/booking_extras_review' },
        { id: 'email-import', name: 'Email import', url: '/email-import', view: 'pages/email_import' },
        { id: 'auto-forward', name: 'Auto-forward help, pop-up', url: `/email-import`, view: 'pages/email_import', open: '[data-bs-target="#autoForwardModal"]' },
        { id: 'email-import-review', name: 'Email import review', url: '/email-import/1/review', view: 'pages/email_import_review' }
    ] },
    { group: 'Expenses', pages: [
        { id: 'budget', name: 'Expenses', url: `${T}/budget`, view: 'pages/budget' },
        { id: 'budget-edit', name: 'Editing an expense', url: `${T}/budget?edit=3`, view: 'pages/budget' },
        { id: 'budget-add', name: 'New expense, pop-up', url: `${T}/budget`, view: 'pages/budget', open: '[data-bs-target="#add-expense"]' },
        { id: 'budget-help', name: 'Expenses help, pop-up', url: `${T}/budget`, view: 'pages/budget', open: '[data-bs-target="#expensesHelpModal"]' },
        { id: 'settle-up-help', name: 'Settle up help, pop-up', url: `${T}/budget`, view: 'pages/budget', open: '[data-bs-target="#settleUpHelpModal"]' },
        { id: 'receipt-scan', name: 'Scan a receipt', url: `${T}/budget/scan-receipt`, view: 'pages/receipt_scan' },
        { id: 'receipt-review', name: 'Receipt review', url: `${T}/budget/scan-receipt`, view: 'pages/receipt_review', ...upload('image/png', 'receiptFile') }
    ] },
    { group: 'Packing list', pages: [
        { id: 'packing', name: 'Packing list', url: `${T}/packing_list`, view: 'pages/packing_list' },
        { id: 'packing-viewer', name: 'Seen by a viewer', url: `${T}/packing_list`, view: 'pages/packing_list', as: 'robin' },
        { id: 'packing-solo', name: 'A trip that isn\'t shared', url: '/trips/3/packing_list', view: 'pages/packing_list' },
        { id: 'packing-help', name: 'Packing help, pop-up', url: `${T}/packing_list`, view: 'pages/packing_list', open: '[data-bs-target="#packingHelpModal"]' },
        { id: 'packing-import', name: 'Import', url: `${T}/packing_list/import`, view: 'pages/packing_list_import' },
        { id: 'packing-import-review', name: 'Import review', url: `${T}/packing_list/import`, view: 'pages/packing_list_import_review', form: { listText: 'sample list' } }
    ] },
    { group: 'Guides', pages: [
        { id: 'guides', name: 'All guides', url: '/guides', view: 'public/guides', as: null },
        ...guides
    ] }
];
