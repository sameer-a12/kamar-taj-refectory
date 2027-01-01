# Kamar-Taj Refectory

Kamar-Taj Refectory is a web app for a college or hostel mess. Students choose before a cutoff time whether they will eat a meal, so the kitchen knows exactly how much to cook. At the counter, staff scan a QR code on the student's phone, and each student can be checked in only once per meal.

Live site: https://kamar-taj-refectory-zoqq.onrender.com

The site runs on a free server. After a quiet period it can need about a minute to wake up. Demo login on request.

![The scanner page on a laptop: the camera box and the code box on the left. On the right, the box "Ready. Show a QR code." and below it the last scans: one green "Checked in" with the student's name and one red "Not checked in" with the reason.](docs/scanner.png)

## The problem

In many messes, the kitchen does not know how many students will come. It cooks too much, and food is thrown away. Or it cooks too little, and students go without a meal. Checking students in by hand is slow, and one person can eat twice by coming back later or by using a friend's card.

This app fixes both parts:

- Students opt in or out before a cutoff. After the cutoff, the choices are locked, and the kitchen sees the final number of veg and non-veg meals.
- At the counter, a QR code that changes every 30 seconds checks the student in. The database makes sure that a student is checked in only once per meal, even when the same code is scanned twice at the same moment.

## What each role can do

| Role | What they can do |
|---|---|
| Student | See the upcoming meals, grouped under Today, Tomorrow or the date. Choose In or Out for each meal until its cutoff, with a countdown. Set the food preference (veg or non-veg). Show a QR code for a meal they are in. |
| Staff | Scan QR codes with the camera, or type or paste a code. See a large green or red result with a short sound, and the last 5 scans. |
| Admin | Create meals with a date, a type (breakfast, lunch or dinner), serving times and a cutoff. See for each meal of a day how many veg and non-veg meals to cook and how many students have checked in. See the ledger of a day. Scan QR codes, like staff. |

There is no sign-up page. Users are created by a seed script.

![The admin Meals page: one box for lunch with large numbers of veg and non-veg meals to cook and a "Checked in" line, and a form for a new meal below.](docs/meals.png)

![The admin Ledger page: a table of the day's events, newest first, with the time, the event, who did it, the student, the meal and the details.](docs/ledger.png)

## How the important parts work

### The cutoff uses the server's clock

The server never trusts the time of the student's phone. Every cutoff check uses the database clock.

A choice is saved by one SQL statement that also checks the cutoff. There is no gap between "check" and "save", so a request that arrives one moment after the cutoff is refused, even when someone calls the API directly.

The countdown in the app also follows the server's time, not the phone's time.

Each choice keeps a copy of the student's food preference. When a student changes the preference later, only meals that are still open are updated. So the kitchen's numbers for a locked meal never change.

### A signed QR code that changes

A QR code holds the student's id, the meal's id and a 30-second time slot. The server signs this with HMAC-SHA256 and a secret key.

- A changed or made-up code has a wrong signature and is refused.
- A code is accepted for 30 to 60 seconds. An old code, for example a screenshot, is refused as expired.
- The student's page fetches a new code every 20 seconds, so the code on screen should still be valid when it is scanned.

### One check-in per meal, decided by the database

The rule "one check-in per student per meal" is a unique constraint in the database. The code never asks "is this student already checked in?" before saving. It just tries to save, and the database refuses a second row.

The check-in and its ledger row are saved in one transaction. Either both are saved, or neither is.

A test sends many scans of the same code at the same moment and proves that exactly one is accepted.

A refused scan always has a clear reason: the code is not valid, the code has expired, the meal is not being served now, the student did not opt in, or the student has already checked in.

### "Not sure" when a reply is lost

Sometimes the scanner sends a check-in, but the reply never arrives, for example on a bad network. The check-in may or may not have been saved.

The scanner does not guess. It shows a red "Not sure if it was saved. Take the phone away and scan again." The second scan gives a clear answer: green if the first one was not saved, or "already checked in" if it was. The unique rule in the database makes the second try safe.

The scanner also ignores the same phone for a few seconds after a result, so a phone that is held in front of the camera is checked in only once.

### The ledger

The ledger records every important event: a meal was created, a choice was made, a food preference was changed, a student checked in. Each row says who did it, for which student and meal, and when.

The ledger is append-only. A database trigger refuses every change or delete of a ledger row.

The admin sees the ledger for one day, newest first.

### Indian time on every computer

The mess works in Indian time (IST). The app shows every time in IST, whatever the time zone of the phone or laptop.

The server also uses Indian time to decide which day a meal or a ledger row belongs to. The client tests run in another time zone on purpose, to prove that the times do not change.

## Technologies

| Part | Used |
|---|---|
| Server | Node.js 24, Express 5 |
| Database | PostgreSQL with plain SQL through `pg` (no ORM), migrations with `node-pg-migrate` |
| Login | `express-session` with sessions stored in PostgreSQL (`connect-pg-simple`), `bcrypt` for passwords |
| QR codes | Node's `crypto` module for the signature, `qrcode` to draw the code, `@zxing/browser` to scan it |
| App | React 19 with Vite, plain CSS |
| Tests | Vitest and Supertest, with a real PostgreSQL test database |
| Hosting | Render for the server and the app, Neon for the database |

In production, the server also serves the built app, so the pages and the API share one address.

## Security

- **Passwords** are stored only as bcrypt hashes (cost 12). For an unknown username, the server still checks against a dummy hash, so the reply takes the same time and does not show which usernames exist.
- **Sessions** are stored in the database. The session id is renewed at every login. Logout deletes the session on the server. A session lasts 7 days.
- **The session cookie** is `HttpOnly` (scripts cannot read it) and `SameSite=Strict` (other sites cannot send it). In production it is also `Secure` (https only).
- **Roles are checked on the server** for every API address. Every address except the health check and the login needs a logged-in user. Hiding a page in the app is never the only protection.
- **Secrets** come from environment variables and are never stored in the code. The server does not start if a secret is missing. The QR secret must be at least 32 characters long and different from the session secret.
- **API replies** are sent with `Cache-Control: no-store`, so the browser does not keep them.

## Run it locally

### 1. What you need

- Node.js 24 or newer
- PostgreSQL (the app was developed with PostgreSQL 19)
- Git

### 2. Get the code and install the packages

```
git clone https://github.com/sameer-a12/kamar-taj-refectory.git


Then, in the cloned folder:

```
cd server
npm install
cd ../client
npm install
```

### 3. Create the two databases

You need one database for development and one for the tests. The name of the test database **must end in `_test`**. The tests refuse to run otherwise, because they empty the test database before every test.

For example, as a PostgreSQL admin user (choose your own password):

```sql
CREATE ROLE refectory LOGIN PASSWORD 'your-password';
CREATE DATABASE refectory_dev OWNER refectory;
CREATE DATABASE refectory_test OWNER refectory;
```

### 4. Fill in the settings

Copy `server/.env.example` to `server/.env` and fill it in:

| Variable | Meaning |
|---|---|
| `PORT` | The port of the API server. Use `4100`, because the app sends its API requests there. |
| `DATABASE_URL` | The address of the development database, in the form `postgres://USER:PASSWORD@localhost:5432/DBNAME`. If the password has special characters, percent-encode them (`@` becomes `%40`). |
| `TEST_DATABASE_URL` | The address of the test database. Its name must end in `_test`. |
| `SEED_PASSWORD` | The password that the seed script gives to all demo users. Only the first 72 bytes are used. |
| `SESSION_SECRET` | A long random value that signs the session cookie. |
| `QR_SECRET` | A long random value that signs the QR codes. At least 32 characters, and different from `SESSION_SECRET`. |

One way to make a random value:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The file `.env` is ignored by Git. Never commit it.

On the live server, `NODE_ENV` is also set to `production`. Do not set it locally.

### 5. Create the tables and the demo users

```
cd server
npm run migrate:up
npm run seed
```

Both commands are safe to run again. They only add what is missing.

### 6. Start the server and the app

In one terminal:

```
cd server
npm run dev
```

In a second terminal:

```
cd client
npm run dev
```

Open http://localhost:5174.

### 7. Log in

The seed creates these users. They all use the password from `SEED_PASSWORD`.

| Username | Role |
|---|---|
| `admin` | admin |
| `staff` | staff |
| `student1` to `student5` | student |

The seed creates no meals. Log in as `admin` to create one.

The browser allows the camera only on `https` or on `localhost`. To try the scanner locally, use the laptop's camera and show the student's QR code on a phone. To open the app on a phone in the same Wi-Fi, start the app with `npx vite --host`, run in the `client` folder.

## Tests

```
cd server
npm test
```

```
cd client
npm test
```

There are **86 tests**: 76 for the server and 10 for the client.

The server tests run against the real test database. They cover:

- the tables and database rules that the migrations create, and the seed script;
- login, logout, sessions and the role check on every API address;
- creating and listing meals, the cutoff (also through direct API calls), and food preferences;
- creating and checking QR codes, including changed, old and badly formed codes;
- check-ins with every refusal reason;
- the head-count and the ledger;
- the production settings: the secure cookie behind a proxy, serving the built app, and no-store on API replies.

The most important tests send many scans of the same QR code at the same moment. Exactly one is accepted, and all others get "already checked in".

The client tests cover the Indian-time display and the rule that decides which camera reads are sent to the server.

## Known limits and next steps

- **No limit on login attempts.** Slow password hashing makes guessing slow, but a limit per user and address would make it safer.
- **Meals cannot be edited or deleted.** A wrong meal must be fixed in the database. A next step is an edit page for meals whose cutoff has not passed.
- **A refused scan does not show the student's name.** The red result shows only the reason. A next step is to show the name when the code is valid.
- **The pages have no automatic tests.** Only the time and scan rules of the app are tested automatically. The pages were checked by hand, also on a phone. A next step is browser tests for the main flows.
