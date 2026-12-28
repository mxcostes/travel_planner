-- Sample data for the design reference. Nobody here is real.
-- {{HASH}} is replaced with a bcrypt hash by build.js.
INSERT INTO users (user_id, username, email, password_hash, forwarding_token, created_at) VALUES
 (1,'maya','maya@example.com','{{HASH}}','Qm7xT2kLp9Vd','2026-01-10'),
 (2,'theo','theo@example.com','{{HASH}}','Zr4nB8wYc1Hs','2026-01-11'),
 (3,'newcomer','newcomer@example.com','{{HASH}}','Ke6pJ3tUa5Gf','2026-12-18'),
 (4,'robin','robin@example.com','{{HASH}}','Wx9dM2vSe7Lq','2026-02-01');
UPDATE users SET email_verified_at = created_at WHERE username <> 'newcomer';
INSERT INTO trips (trip_id,user_id,trip_name,start_date,end_date,trip_length,start_location,end_location,created_at) VALUES
 (1,1,'Portugal in Spring','2027-03-12','2027-03-20',NULL,'Boston, MA, USA','Lisbon, Portugal','2026-11-01'),
 (2,1,'Kyoto and Osaka','2026-04-03','2026-04-14',NULL,'Boston, MA, USA','Kyoto, Japan','2026-01-12'),
 (3,1,'Patagonia Someday',NULL,NULL,10,'Boston, MA, USA','El Chaltén, Argentina','2026-10-02'),
 (4,2,'Sicily With the Cousins','2027-06-05','2027-06-13',NULL,'New York, NY, USA','Catania, Italy','2026-11-20'),
 (5,1,'Montréal Long Weekend','2027-05-21','2027-05-24',NULL,'Boston, MA, USA','Montréal, QC, Canada','2026-12-01'),
 (6,4,'Christmas Markets','2026-12-15','2026-12-22',NULL,'London, UK','Vienna, Austria','2026-09-12'),
 (7,1,'Maine Coast Drive','2025-08-09','2025-08-16',NULL,'Boston, MA, USA','Bar Harbor, ME, USA','2025-05-12'),
 (8,1,'Iceland, Maybe',NULL,NULL,6,'Boston, MA, USA','Reykjavík, Iceland','2026-03-02'),
 (9,4,'Prague Work Days','2026-12-17','2026-12-19',NULL,'London, UK','Prague, Czechia','2026-10-20');
-- Its days start and end at the lodging, except the 15th.
INSERT INTO trip_lodging_days (trip_id, day, shown) VALUES (1, '2027-03-15', 0);
UPDATE trips SET lodging_trips = 1 WHERE trip_id = 1;
INSERT INTO trip_users (trip_id,user_id,role,hide_expenses,added_at) VALUES
 (1,1,'owner',0,'2026-11-01'),(1,2,'editor',0,'2026-11-02'),(1,4,'viewer',1,'2026-11-03'),
 (2,1,'owner',0,'2026-01-12'),(3,1,'owner',0,'2026-10-02'),(5,1,'owner',0,'2026-12-01'),(7,1,'owner',0,'2025-05-12'),(8,1,'owner',0,'2026-03-02'),
 (4,2,'owner',0,'2026-11-20'),(4,1,'editor',0,'2026-11-21'),(6,4,'owner',0,'2026-09-12'),(9,4,'owner',0,'2026-10-20');
UPDATE trip_users SET archived_at = '2026-09-01' WHERE trip_id = 8;
-- The invite's link is /invite?token=sample-invite-link-000000000000000000000000
INSERT INTO trip_invites (invite_id,trip_id,email,role,hide_expenses,token_hash,invited_by,expires_at,created_at) VALUES
 (1,1,'sam@example.com','editor',0,'0ba79fba0eae754c51c602734277c4b72b5f63362812531792472add1cd9228b',1,'2099-01-01','2026-12-17');
-- The link is /auth/verify-email?token=sample-email-link-0000000000000000000000000
INSERT INTO email_verifications (token_hash,user_id,email,expires_at) VALUES ('bf733bba7868de3addf0cc42142e91664604012b245a5456dea9279a100d67a0',3,'newcomer@example.com','2099-01-01');
INSERT INTO trip_stops (stop_id,trip_id,place,arrive_date,leave_date,arrive_day,leave_day,created_at) VALUES
 (1,1,'Lisbon, Portugal','2027-03-13','2027-03-17',NULL,NULL,'2026-11-01'),
 (2,1,'Porto, Portugal','2027-03-17','2027-03-20',NULL,NULL,'2026-11-01'),
 (3,3,'El Calafate, Argentina',NULL,NULL,1,4,'2026-10-02'),
 (4,3,'El Chaltén, Argentina',NULL,NULL,4,NULL,'2026-10-02');
INSERT INTO bookings (booking_id,trip_id,accommodation_type,vendor_name,start_date,end_date,location,start_location,end_location,booking_link,confirmation_number,file_name,original_name,extracted_data,uploaded_at) VALUES
 (1,1,'Transportation','TAP Air Portugal','2027-03-12','2027-03-13',NULL,'Boston (BOS)','Lisbon (LIS)','https://example.com/tap','TP8K2Q','sample-1.pdf','tap-eticket.pdf',
  '{"booking":{"accommodation_type":"Transportation","vendor_name":"TAP Air Portugal","start_date":"2027-03-12","end_date":"2027-03-13","confirmation_number":"TP8K2Q"},"itinerary_segments":[{"activity_type":"Travel","activity_name":"Flight TP 216 Boston to Lisbon","activity_date":"2027-03-12","start_time":"21:35","location":"Boston (BOS)","details":"Seats 22A, 22B"},{"activity_type":"Travel","activity_name":"Arrive in Lisbon (TP 216)","activity_date":"2027-03-13","start_time":"08:50","location":"Lisbon (LIS)","details":"Terminal 1"}],"expense_items":[{"category":"Transportation","amount":1184.4,"currency":"USD","description":"Two round-trip fares","expense_date":"2026-11-02"},{"category":"Transportation","amount":60,"currency":"USD","description":"Seat selection","expense_date":"2026-11-02"}]}','2026-11-02'),
 (2,1,'Lodging','Casa do Miradouro','2027-03-13','2027-03-17','Rua da Saudade 14, Alfama, Lisbon, Portugal',NULL,NULL,'https://example.com/casa','CM-40917',NULL,NULL,'{"booking":{"accommodation_type":"Lodging","vendor_name":"Casa do Miradouro","check_in_time":"15:00","check_out_time":"11:00"}}','2026-11-04'),
 (3,1,'Activity','Sintra Small-Group Day Trip','2027-03-15',NULL,'Sintra, Portugal',NULL,NULL,NULL,'SN-2231',NULL,NULL,NULL,'2026-11-09'),
 (4,1,'Food','Taberna do Bairro','2027-03-14',NULL,'Rua das Gáveas 20, Lisbon, Portugal',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-11-12');
UPDATE bookings SET notes = 'Small group, 8 people\nTotal price: 96.00 EUR' WHERE booking_id = 3;
INSERT INTO itinerary (activity_id,trip_id,activity_type,activity_name,activity_date,day_number,start_time,duration,location,details,lat,lng,time_locked) VALUES
 (1,1,'Travel','Flight TP 216 to Lisbon','2027-03-12',NULL,'21:35:00','06:15:00','Boston (BOS)','Seats 22A, 22B',42.3656,-71.0096,NULL),
 (2,1,'Food','Pastries at the corner bakery','2027-03-14',NULL,'09:00:00','00:45:00','Largo da Graça, Lisbon, Portugal','Try the queijadas',38.7166,-9.1305,NULL),
 (3,1,'Activity','São Jorge Castle','2027-03-14',NULL,'10:30:00','01:30:00','Castelo de São Jorge, Lisbon, Portugal','Timed entry, tickets on phone',38.7139,-9.1335,1),
 (4,1,'Activity','Alfama walking loop','2027-03-14',NULL,'13:00:00','02:00:00','Alfama, Lisbon, Portugal',NULL,38.7121,-9.1300,NULL),
 (5,1,'Activity','National Tile Museum','2027-03-14',NULL,NULL,'01:30:00','Museu Nacional do Azulejo, Lisbon, Portugal','Closed Mondays',38.7249,-9.1137,NULL),
 (6,1,'Food','Dinner at Taberna do Bairro','2027-03-14',NULL,'19:30:00','02:00:00','Rua das Gáveas 20, Lisbon, Portugal','Reservation for 2',38.7128,-9.1441,1),
 (7,1,'Activity','Sintra day trip','2027-03-15',NULL,'09:00:00','08:00:00','Sintra, Portugal','Meet at Rossio station',38.8029,-9.3817,1),
 (8,1,'Travel','Train to Porto','2027-03-17',NULL,'12:30:00','03:00:00','Lisboa Santa Apolónia, Lisbon, Portugal',NULL,38.7139,-9.1226,1),
 (9,1,'Activity','Port cellar tour','2027-03-18',NULL,'15:00:00','01:30:00','Vila Nova de Gaia, Portugal',NULL,41.1372,-8.6110,NULL),
 (20,3,'Travel','Fly into El Calafate',NULL,1,'14:00:00','03:20:00','El Calafate, Argentina',NULL,-50.2803,-72.0533,NULL),
 (21,3,'Activity','Perito Moreno boardwalks',NULL,2,'10:00:00','04:00:00','Perito Moreno Glacier, Argentina','Bring layers',-50.4967,-73.1377,NULL),
 (22,3,'Food','Lamb dinner in town',NULL,2,'20:00:00','01:30:00','El Calafate, Argentina',NULL,-50.3379,-72.2648,NULL);
INSERT INTO expenses (expense_id,trip_id,category,amount,currency,paid_by_user_id,description,expense_date,receipt_file,receipt_original_name) VALUES
 (1,1,'Transportation',1184.40,'USD',1,'Two round-trip fares','2026-11-02','r1.pdf','tap-receipt.pdf'),
 (2,1,'Lodging',540.00,'EUR',2,'Casa do Miradouro, 4 nights','2026-11-04',NULL,NULL),
 (3,1,'Activities',96.00,'EUR',1,'Sintra day trip for two','2026-11-09',NULL,NULL),
 (4,1,'Food',38.50,'USD',2,'Airport dinner','2026-11-12',NULL,NULL),
 (5,1,'Miscellaneous',24.99,'USD',1,'Plug adapters','2026-11-12',NULL,NULL);
INSERT INTO trip_payments (trip_id,from_user_id,to_user_id,amount,currency,created_at) VALUES (1,2,1,100.00,'USD','2026-11-20');
INSERT INTO packing_list (item_id,trip_id,item_name,packed,user_id) VALUES
 (1,1,'First aid kit',1,NULL),(2,1,'Plug adapters',1,NULL),(3,1,'Travel umbrella',0,NULL),
 (4,1,'Passport',1,1),(5,1,'Walking shoes',0,1),(6,1,'Rain jacket',0,1),(7,1,'Phone charger',0,1),(8,1,'4x shirts',0,1);
INSERT INTO pending_imports (import_id,user_id,sender_email,original_name,extracted_data,status,received_at) VALUES
 (1,1,'maya@example.com','Your Porto reservation','{"booking":{"accommodation_type":"Lodging","vendor_name":"Ribeira River Rooms","start_date":"2027-03-17","end_date":"2027-03-20","location":"Cais da Ribeira 8, Porto, Portugal","confirmation_number":"RR-5512"},"itinerary_segments":[],"expense_items":[]}','pending','2026-12-17 09:20:00'),
 (2,1,'maya@example.com','Updated e-ticket receipt','{"booking":{"accommodation_type":"Transportation","vendor_name":"TAP Air Portugal","start_date":"2027-03-12","end_date":"2027-03-13","start_location":"Boston (BOS)","end_location":"Lisbon (LIS)","confirmation_number":"TP8K2Q"},"itinerary_segments":[],"expense_items":[]}','pending','2026-12-16 18:05:00');
-- A stay-in-sync example: an emailed booking whose activity and cost were added from it.
UPDATE bookings SET original_name = 'Your Sintra tour is confirmed', extracted_data = '{"booking":{"accommodation_type":"Activity","vendor_name":"Sintra Small-Group Day Trip","start_date":"2027-03-15","start_time":"09:00","end_time":"17:00","confirmation_number":"SN-2231","phone":"+351 210 000 000","notes":"2 guests\\nMeet at Rossio station, main entrance\\nPalace tickets included\\nFree cancellation until Mar 12"},"itinerary_segments":[{"activity_type":"Activity","activity_name":"Sintra day trip","activity_date":"2027-03-15","start_time":"09:00"}],"expense_items":[{"category":"Activities","amount":96,"currency":"EUR","description":"Sintra day trip for two"}]}' WHERE booking_id = 3;
INSERT INTO pending_imports (import_id,user_id,sender_email,original_name,extracted_data,status,received_at)
 SELECT 3, 1, 'maya@example.com', original_name, extracted_data, 'reviewed', '2026-11-09' FROM bookings WHERE booking_id = 3;
UPDATE bookings SET travel_number = 'TP 216', notes = 'Seats 22A, 22B\nTerminal E\n1 checked bag each' WHERE booking_id = 1;
