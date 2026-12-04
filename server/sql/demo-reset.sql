DELETE FROM task_occurrences;
DELETE FROM task_assignees;
DELETE FROM tasks;
DELETE FROM task_categories;
DELETE FROM list_items;
DELETE FROM lists;
DELETE FROM meal_plan;
DELETE FROM calendar_cache;
DELETE FROM calendar_connections;
DELETE FROM kiosk_devices;
DELETE FROM external_identities;
DELETE FROM invitations;
DELETE FROM audit_entries;
DELETE FROM billing_events;
DELETE FROM billing_identities;
DELETE FROM sessions;
DELETE FROM user_modules;
DELETE FROM role_modules;
DELETE FROM users;
DELETE FROM member_roles;
DELETE FROM moderation_terms;
DELETE FROM settings;
DELETE FROM holidays;
DELETE FROM instance_operators;
DELETE FROM pricing_config;
DELETE FROM clans;

INSERT INTO clans (id, name, operational_status, billing_status, status_reason, currency, price_monthly, price_yearly, price_overridden, member_quota, calendar_quota, upload_quota, operational_status_changed_at, billing_status_changed_at, onboarding_completed_at, anonymized_at, deleted_at, created_at, updated_at)
VALUES (1, 'Fraser', 'active', 'active', NULL, 'usd', 500, 5000, 0, NULL, NULL, NULL, '1970-01-01 00:00:00', '1970-01-01 00:00:00', datetime('now'), NULL, NULL, datetime('now'), datetime('now'));

INSERT INTO pricing_config (id, currency, monthly_price, yearly_price, trial_days, member_quota, calendar_quota, upload_byte_quota, updated_at)
VALUES (1, 'usd', 500, 5000, 30, 10, 5, 104857600, datetime('now'));

INSERT INTO billing_identities (id, email, clan_id, verified_at, trial_started_at, trial_ends_at, stripe_customer_id, stripe_subscription_id, billing_plan, current_period_end, created_at)
VALUES (1, 'demo@clanboard.app', 1, datetime('now'), datetime('now'), datetime('now', '+100 years'), 'cus_demo', 'sub_demo', 'active', datetime('now', '+100 years'), datetime('now'));

INSERT INTO modules (clan_id, name, enabled) VALUES
  (1, 'dashboard', 1),
  (1, 'tasks', 1),
  (1, 'lists', 1),
  (1, 'meal-plan', 1),
  (1, 'calendar', 1),
  (1, 'admin', 1);

INSERT INTO member_roles (id, clan_id, name, created_at) VALUES
  (1, 1, 'Parent', datetime('now')),
  (2, 1, 'Older Kids', datetime('now')),
  (3, 1, 'Younger Kids', datetime('now'));

INSERT INTO role_modules (clan_id, role_id, name, enabled, caps) VALUES
  (1, 1, 'tasks', 1, '{"view_others":true,"create":true,"create_unassigned":true,"assign_self":true,"assign_others":true,"volunteer":true,"reassign":true,"edit":true,"delete":true,"update_deadline":true,"complete_own":true,"complete_others":true,"review":true}'),
  (1, 1, 'meal-plan', 1, '{"edit":true}'),
  (1, 1, 'lists', 1, '{"create_lists":true,"delete_lists":true,"add_items":true,"remove_items":true,"complete_items":true}'),
  (1, 1, 'calendar', 1, '{}'),
  (1, 2, 'tasks', 1, '{"view_others":true,"create":true,"create_unassigned":true,"assign_self":true,"assign_others":false,"volunteer":true,"reassign":false,"edit":true,"delete":true,"update_deadline":true,"complete_own":true,"complete_others":false,"review":false}'),
  (1, 2, 'meal-plan', 1, '{"edit":false}'),
  (1, 2, 'lists', 1, '{"create_lists":true,"delete_lists":false,"add_items":true,"remove_items":false,"complete_items":true}'),
  (1, 2, 'calendar', 1, '{}'),
  (1, 3, 'tasks', 1, '{"view_others":false,"create":false,"create_unassigned":false,"assign_self":true,"assign_others":false,"volunteer":true,"reassign":false,"edit":false,"delete":false,"update_deadline":false,"complete_own":true,"complete_others":false,"review":false}'),
  (1, 3, 'meal-plan', 1, '{"edit":false}'),
  (1, 3, 'lists', 1, '{"create_lists":false,"delete_lists":false,"add_items":true,"remove_items":false,"complete_items":true}'),
  (1, 3, 'calendar', 1, '{}');

INSERT INTO settings (clan_id, key, value) VALUES
  (1, 'system.onboarding_backfill_v1', '1');

INSERT INTO users (id, clan_id, name, photo_url, birthday, gender, role_id, nav_scope, theme, is_admin, is_kiosk, system_account, password_hash, email, login_enabled, failed_attempts, locked, must_change_password, created_at) VALUES
  (1, 1, 'Claire', '/demo/avatars/Claire.png', CASE WHEN date('now', '-35 years') < strftime('%Y', date('now', '-35 years')) || '-10-20' THEN CAST(strftime('%Y', date('now', '-35 years')) AS INTEGER) - 1 ELSE CAST(strftime('%Y', date('now', '-35 years')) AS INTEGER) END || '-10-20', 'female', 1, 'all', 'system', 1, 0, 0, '$2b$10$sPsEn8rorleo0FnK9vk9K.B/sKjgOTtlSTUJhmWashetyJPXKfBwS', 'demo@clanboard.app', 1, 0, 0, 0, datetime('now')),
  (2, 1, 'Jamie', '/demo/avatars/Jamie.png', CASE WHEN date('now', '-37 years') < strftime('%Y', date('now', '-37 years')) || '-05-17' THEN CAST(strftime('%Y', date('now', '-37 years')) AS INTEGER) - 1 ELSE CAST(strftime('%Y', date('now', '-37 years')) AS INTEGER) END || '-05-17', 'male', 1, 'all', 'system', 0, 0, 0, NULL, NULL, 0, 0, 0, 0, datetime('now')),
  (3, 1, 'Brianna', '/demo/avatars/Brianna.png', CASE WHEN date('now', '-12 years') < strftime('%Y', date('now', '-12 years')) || '-11-23' THEN CAST(strftime('%Y', date('now', '-12 years')) AS INTEGER) - 1 ELSE CAST(strftime('%Y', date('now', '-12 years')) AS INTEGER) END || '-11-23', 'female', 2, 'all', 'system', 0, 0, 0, NULL, NULL, 0, 0, 0, 0, datetime('now')),
  (4, 1, 'William', '/demo/avatars/William.png', CASE WHEN date('now', '-9 years') < strftime('%Y', date('now', '-9 years')) || '-01-09' THEN CAST(strftime('%Y', date('now', '-9 years')) AS INTEGER) - 1 ELSE CAST(strftime('%Y', date('now', '-9 years')) AS INTEGER) END || '-01-09', 'male', 3, 'all', 'system', 0, 0, 0, NULL, NULL, 0, 0, 0, 0, datetime('now')),
  (5, 1, 'Frances', '/demo/avatars/Frances.png', CASE WHEN date('now', '-6 years') < strftime('%Y', date('now', '-6 years')) || '-06-01' THEN CAST(strftime('%Y', date('now', '-6 years')) AS INTEGER) - 1 ELSE CAST(strftime('%Y', date('now', '-6 years')) AS INTEGER) END || '-06-01', 'female', 3, 'all', 'system', 0, 0, 0, NULL, NULL, 0, 0, 0, 0, datetime('now'));

INSERT INTO task_categories (id, clan_id, name, color, is_default, created_at) VALUES
  (1, 1, 'Chores', '#4f46e5', 1, datetime('now')),
  (2, 1, 'School', '#0891b2', 0, datetime('now')),
  (3, 1, 'Household', '#16a34a', 0, datetime('now'));

INSERT INTO tasks (id, clan_id, name, description, category_id, due_at, requires_adult_review, recurrence_type, recurrence_interval, recurrence_period, recurrence_days_of_week, recurrence_start_date, due_time, icon, created_at) VALUES
  (1, 1, 'Unload the dishwasher', 'Clear the rack and put everything away.', 1, date('now', 'weekday 0', '-6 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '19:00', 'home', datetime('now')),
  (2, 1, 'Cook dinner', 'Plan a balanced meal and clean up afterward.', 1, date('now', 'weekday 0', '-5 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '18:00', 'chef', datetime('now')),
  (3, 1, 'Take out trash and recycling', 'Sort recycling, tie bags, and set out the bins.', 1, date('now', 'weekday 0', '-4 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '20:00', 'trash', datetime('now')),
  (4, 1, 'Feed the dog', 'Measure one cup of food and refill the water bowl.', 3, date('now', 'weekday 0', '-6 days'), 1, 'daily', 1, 'day', NULL, date('now', 'weekday 0', '-6 days'), '08:00', 'paw', datetime('now')),
  (5, 1, 'Tidy the playroom', 'Put blocks, books, and toys back in their bins.', 1, date('now', 'weekday 0', '-3 days'), 1, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '17:30', 'toys', datetime('now')),
  (6, 1, 'Vacuum the living room', 'Vacuum the rug and under the sofa cushions.', 1, date('now', 'weekday 0', '-2 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '17:00', 'vacuum', datetime('now')),
  (7, 1, 'Clean the bathrooms', 'Wipe counters, mirrors, sinks, and floors.', 1, date('now', 'weekday 0', '-1 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '10:00', 'sparkles', datetime('now')),
  (8, 1, 'Weekly grocery run', 'Pick up everything on the Walmart and Costco lists.', 1, date('now', 'weekday 0', '-1 days'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '11:00', 'cart', datetime('now')),
  (9, 1, 'Prep school lunches', 'Pack lunches and snacks for the week ahead.', 1, date('now', 'weekday 0'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '16:00', 'lunch', datetime('now')),
  (10, 1, 'Pack school backpacks', 'Homework, folders, water bottles, and permission slips.', 2, date('now', 'weekday 0', '-5 days'), 0, 'weekdays', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '07:45', 'backpack', datetime('now')),
  (11, 1, 'Practice piano', 'Twenty minutes of scales and one new song.', 2, date('now', 'weekday 0', '-5 days'), 1, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '16:30', 'music', datetime('now')),
  (12, 1, 'Read for twenty minutes', 'Choose a book from the school reading list.', 2, date('now', 'weekday 0', '-6 days'), 1, 'daily', 1, 'day', NULL, date('now', 'weekday 0', '-6 days'), '20:00', 'book', datetime('now')),
  (13, 1, 'Water the houseplants', 'Check the soil and water only the dry pots.', 3, date('now', 'weekday 0', '-2 days'), 1, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '18:30', 'leaf', datetime('now')),
  (14, 1, 'Put away the laundry', 'Fold and deliver everyone''s clean clothes.', 1, date('now', 'weekday 0'), 0, 'weekly', 1, 'week', NULL, date('now', 'weekday 0', '-6 days'), '15:00', 'shirt', datetime('now')),
  (15, 1, 'Sort the mail', 'Recycle envelopes and put letters on the counter.', 1, date('now'), 0, NULL, 1, NULL, NULL, NULL, '17:30', 'home', datetime('now')),
  (16, 1, 'Plan tomorrow''s dinner', 'Choose a balanced meal and add anything needed to the list.', 1, date('now'), 0, NULL, 1, NULL, NULL, NULL, '18:30', 'chef', datetime('now')),
  (17, 1, 'Take the dog for a walk', 'Walk around the block and bring the leash back inside.', 3, date('now'), 0, NULL, 1, NULL, NULL, NULL, '16:00', 'paw', datetime('now')),
  (18, 1, 'Check the tire pressure', 'Check all four tires and top them up if needed.', 3, date('now'), 0, NULL, 1, NULL, NULL, NULL, '16:30', 'home', datetime('now')),
  (19, 1, 'Practice spelling words', 'Review the list twice and write each word once.', 2, date('now'), 0, NULL, 1, NULL, NULL, NULL, '16:15', 'book', datetime('now')),
  (20, 1, 'Feed the cat', 'Fill the bowl and refresh the water.', 3, date('now'), 0, NULL, 1, NULL, NULL, NULL, '17:00', 'paw', datetime('now')),
  (21, 1, 'Put away your shoes', 'Line up shoes by the front door.', 1, date('now'), 0, NULL, 1, NULL, NULL, NULL, '17:15', 'home', datetime('now')),
  (22, 1, 'Water the garden', 'Water the raised beds until the soil is damp.', 3, date('now'), 0, NULL, 1, NULL, NULL, NULL, '18:00', 'leaf', datetime('now')),
  (23, 1, 'Pick up your toys', 'Return blocks and books to their bins.', 1, date('now'), 0, NULL, 1, NULL, NULL, NULL, '17:45', 'toys', datetime('now')),
  (24, 1, 'Brush your teeth', 'Brush for two minutes before bed.', 1, date('now'), 0, NULL, 1, NULL, NULL, NULL, '20:00', 'home', datetime('now'));

UPDATE tasks SET completed_at = datetime('now') WHERE clan_id = 1 AND id IN (15, 17, 19, 21, 23);

INSERT INTO task_assignees (clan_id, task_id, user_id) VALUES
  (1, 1, 1),
  (1, 1, 2),
  (1, 2, 2),
  (1, 3, 3),
  (1, 4, 4),
  (1, 5, 5),
  (1, 6, 3),
  (1, 6, 2),
  (1, 7, 1),
  (1, 8, 1),
  (1, 8, 2),
  (1, 9, 1),
  (1, 10, 3),
  (1, 11, 4),
  (1, 12, 5),
  (1, 13, 4),
  (1, 14, 1),
  (1, 15, 1),
  (1, 16, 1),
  (1, 17, 2),
  (1, 18, 2),
  (1, 19, 3),
  (1, 20, 3),
  (1, 21, 4),
  (1, 22, 4),
  (1, 23, 5),
  (1, 24, 5);

INSERT INTO task_occurrences (id, clan_id, task_id, occurrence_date, completed_at, completed_by, reviewed_at, skipped_at) VALUES
  (1, 1, 1, date('now', '-1 day'), datetime('now', '-1 day'), 1, NULL, NULL),
  (2, 1, 4, date('now', '-1 day'), datetime('now', '-1 day'), 4, datetime('now'), NULL),
  (3, 1, 10, date('now', '-2 day'), datetime('now', '-2 day'), 3, NULL, NULL),
  (4, 1, 12, date('now', '-1 day'), datetime('now', '-1 day'), 5, datetime('now'), NULL);

INSERT INTO lists (id, clan_id, name, created_at) VALUES
  (1, 1, 'Walmart', datetime('now')),
  (2, 1, 'Costco', datetime('now')),
  (3, 1, 'Target', datetime('now')),
  (4, 1, 'CVS', datetime('now'));

INSERT INTO list_items (id, clan_id, list_id, text, checked, checked_at, deleted_at, added_by, created_at) VALUES
  (1, 1, 1, 'Whole milk', 0, NULL, NULL, 'Claire', datetime('now')),
  (2, 1, 1, 'Eggs', 0, NULL, NULL, 'Claire', datetime('now')),
  (3, 1, 1, 'Bananas', 1, datetime('now'), NULL, 'Jamie', datetime('now')),
  (4, 1, 1, 'Whole wheat bread', 0, NULL, NULL, 'Claire', datetime('now')),
  (5, 1, 1, 'Paper towels', 0, NULL, NULL, 'Jamie', datetime('now')),
  (6, 1, 1, 'Dish soap', 0, NULL, NULL, 'Claire', datetime('now')),
  (7, 1, 2, 'Rotisserie chicken', 0, NULL, NULL, 'Jamie', datetime('now')),
  (8, 1, 2, 'Greek yogurt', 0, NULL, NULL, 'Claire', datetime('now')),
  (9, 1, 2, 'Blueberries', 0, NULL, NULL, 'Claire', datetime('now')),
  (10, 1, 2, 'Olive oil', 1, datetime('now'), NULL, 'Jamie', datetime('now')),
  (11, 1, 2, 'Toilet paper', 0, NULL, NULL, 'Claire', datetime('now')),
  (12, 1, 2, 'Ground turkey', 0, NULL, NULL, 'Jamie', datetime('now')),
  (13, 1, 3, 'Laundry detergent', 0, NULL, NULL, 'Claire', datetime('now')),
  (14, 1, 3, 'Toothpaste', 0, NULL, NULL, 'Claire', datetime('now')),
  (15, 1, 3, 'Shampoo', 0, NULL, NULL, 'Jamie', datetime('now')),
  (16, 1, 3, 'Sponges', 1, datetime('now'), NULL, 'Brianna', datetime('now')),
  (17, 1, 3, 'Snack bags', 0, NULL, NULL, 'Brianna', datetime('now')),
  (18, 1, 4, 'Multivitamins', 0, NULL, NULL, 'Claire', datetime('now')),
  (19, 1, 4, 'Bandages', 0, NULL, NULL, 'Claire', datetime('now')),
  (20, 1, 4, 'Allergy medicine', 0, NULL, NULL, 'Jamie', datetime('now')),
  (21, 1, 4, 'Facial tissues', 1, datetime('now'), NULL, 'Jamie', datetime('now')),
  (22, 1, 4, 'Hand soap', 0, NULL, NULL, 'Claire', datetime('now'));

INSERT INTO meal_plan (id, clan_id, date, meal_slot, text, created_at) VALUES
  (1, 1, date('now', 'weekday 0', '-6 days'), 'breakfast', 'Oatmeal with blueberries and walnuts', datetime('now')),
  (2, 1, date('now', 'weekday 0', '-6 days'), 'lunch', 'Turkey and avocado sandwich with apple slices', datetime('now')),
  (3, 1, date('now', 'weekday 0', '-6 days'), 'dinner', 'Baked salmon with broccoli and brown rice', datetime('now')),
  (4, 1, date('now', 'weekday 0', '-5 days'), 'breakfast', 'Greek yogurt parfait with granola', datetime('now')),
  (5, 1, date('now', 'weekday 0', '-5 days'), 'lunch', 'Quinoa salad with chickpeas and vegetables', datetime('now')),
  (6, 1, date('now', 'weekday 0', '-5 days'), 'dinner', 'Chicken stir-fry with snap peas', datetime('now')),
  (7, 1, date('now', 'weekday 0', '-4 days'), 'breakfast', 'Scrambled eggs with whole-grain toast', datetime('now')),
  (8, 1, date('now', 'weekday 0', '-4 days'), 'lunch', 'Hummus and vegetable wrap', datetime('now')),
  (9, 1, date('now', 'weekday 0', '-4 days'), 'dinner', 'Pasta primavera with side salad', datetime('now')),
  (10, 1, date('now', 'weekday 0', '-3 days'), 'breakfast', 'Smoothie bowl with banana and strawberries', datetime('now')),
  (11, 1, date('now', 'weekday 0', '-3 days'), 'lunch', 'Lentil soup with whole-grain roll', datetime('now')),
  (12, 1, date('now', 'weekday 0', '-3 days'), 'dinner', 'Taco night with black beans and salad', datetime('now')),
  (13, 1, date('now', 'weekday 0', '-2 days'), 'breakfast', 'Cottage cheese with pineapple', datetime('now')),
  (14, 1, date('now', 'weekday 0', '-2 days'), 'lunch', 'Tuna salad on greens', datetime('now')),
  (15, 1, date('now', 'weekday 0', '-2 days'), 'dinner', 'Turkey meatballs with roasted zucchini', datetime('now')),
  (16, 1, date('now', 'weekday 0', '-1 days'), 'breakfast', 'Whole-grain pancakes with berries', datetime('now')),
  (17, 1, date('now', 'weekday 0', '-1 days'), 'lunch', 'Veggie omelet with toast', datetime('now')),
  (18, 1, date('now', 'weekday 0', '-1 days'), 'dinner', 'Vegetable pizza with side salad', datetime('now')),
  (19, 1, date('now', 'weekday 0'), 'breakfast', 'Egg muffins with spinach and cheese', datetime('now')),
  (20, 1, date('now', 'weekday 0'), 'lunch', 'Chicken salad with whole-grain crackers', datetime('now')),
  (21, 1, date('now', 'weekday 0'), 'dinner', 'Roast chicken with sweet potatoes and green beans', datetime('now')),
  (22, 1, date('now', 'weekday 0', '-6 days'), 'snack', 'Apple slices with almond butter', datetime('now')),
  (23, 1, date('now', 'weekday 0', '-5 days'), 'snack', 'Carrot sticks with hummus', datetime('now')),
  (24, 1, date('now', 'weekday 0', '-4 days'), 'snack', 'Banana with peanut butter', datetime('now')),
  (25, 1, date('now', 'weekday 0', '-3 days'), 'snack', 'Greek yogurt with berries', datetime('now')),
  (26, 1, date('now', 'weekday 0', '-2 days'), 'snack', 'String cheese with whole-grain crackers', datetime('now')),
  (27, 1, date('now', 'weekday 0', '-1 days'), 'snack', 'Trail mix with nuts and dried fruit', datetime('now')),
  (28, 1, date('now', 'weekday 0'), 'snack', 'Cucumber slices with tzatziki', datetime('now'));
