// Sample answers for the outside services the app calls (see preload.js).
const image = (n) => `/__ref/activity-${n}.svg`;
const product = (n, title, rating, reviewCount, price, durationMinutes, freeCancellation = true) => ({
    code: `S${n}`, title, url: 'https://www.viator.com/', image: image(n),
    rating, reviewCount, price, currency: 'USD', durationMinutes, freeCancellation
});
exports.products = [
    product(1, 'Old Town Walking Tour With a Local', 4.9, 2140, 24, 180),
    product(2, 'Small-Group Food and Wine Evening', 4.8, 1312, 89, 210),
    product(3, 'Sunset Sailing on the River', 4.7, 864, 41, 120),
    product(1, 'Hands-On Pastry Workshop', 4.9, 530, 62, 120, false),
    product(2, 'Palaces and Coast Day Trip', 4.8, 3105, 95, 540),
    product(3, 'Tram and Viewpoints Photo Walk', 4.6, 218, 35, 150)
];
exports.ai = {
    extract_trip_document: {
        booking: { accommodation_type: 'Transportation', vendor_name: 'TAP Air Portugal', start_date: '2027-03-12', end_date: '2027-03-13',
            start_location: 'Boston (BOS)', end_location: 'Lisbon (LIS)', confirmation_number: 'TP8K2Q', booking_link: 'https://example.com/tap' },
        itinerary_segments: [], expense_items: []
    },
    extract_itinerary_plan: {
        nights: [
            { date: '2027-03-16', place: 'Lisbon' }, { date: '2027-03-17', place: 'Porto' },
            { date: '2027-03-18', place: 'Porto' }, { date: '2027-03-19', place: 'Porto' }
        ],
        itinerary_segments: [
            { activity_type: 'Activity', activity_name: 'Belém Tower', activity_date: '2027-03-16', start_time: '10:00', location: 'Belém Tower, Lisbon', details: 'Go early' },
            { activity_type: 'Travel', activity_name: 'Train to Porto', activity_date: '2027-03-17', start_time: '13:05', location: 'Lisboa Santa Apolónia, Lisbon', details: null },
            { activity_type: 'Food', activity_name: 'Francesinha lunch', activity_date: '2027-03-18', start_time: '12:30', location: 'Baixa, Porto', details: null },
            { activity_type: 'Activity', activity_name: 'Beach walk', activity_date: '2027-03-22', start_time: null, location: 'Matosinhos, Porto', details: 'After the trip ends' }
        ],
        expense_items: [{ category: 'Transportation', amount: 70, currency: 'EUR', description: 'Two train tickets', expense_date: '2027-03-17' }]
    },
    extract_packing_list: {
        items: ['Sunscreen', 'Rain jacket', 'Reusable water bottle', 'Headphones', 'Passport', 'Light scarf', 'Plug adapter', 'Headphones'].map(item_name => ({ item_name }))
    },
    extract_receipt: { category: 'Food', amount: 27.8, currency: 'EUR', description: 'Lunch at the market hall', expense_date: '2027-03-14' }
};
