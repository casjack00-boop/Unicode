# UniMarket

A buy-and-sell marketplace for verified UT Tyler students. Students sign up with their school email, list textbooks, furniture, electronics and dorm gear, and meet up on campus to trade. No strangers, no shipping.

UniMarket is a Progressive Web App (PWA): it runs in any browser and can be added to a phone's home screen.

## Features

| Feature | What it does |
|---|---|
| Student verification | Sign up with a `@patriots.uttyler.edu` email and a 6-digit code |
| Browse and search | Search by title, description, category, author or ISBN; filter by category, condition, department and housing; sort by price or date |
| Item page | Up to 3 photos, price, condition, description, meeting spot and seller |
| Post an item | Sell form with photo uploads and textbook details (department, course, edition, author, ISBN) |
| ISBN lookup | Type or scan a textbook barcode to fill in the book details automatically (Open Library) |
| My Listings | Edit active listings and photographs, mark items sold, relist them, or remove them |
| Reputation | Completed buyers can rate sellers (one editable rating per buyer–seller pair); sellers can rate buyers per completed deal; separate review histories |
| Messaging | Private chat between a buyer and seller about a listing, with an inbox and unread counts |
| Profiles | Your own profile (edit, log out) and other students' profiles with their listings and ratings |
| Roommate finder | Post a roommate ad with budget, move-in date, lease length and on/off campus; filter by location and budget; privately message a verified poster |
| Offers and reservations | Buyers make offers, sellers accept and reserve items, and unconfirmed reservations expire |
| Campus meetups | Suggested campus meeting spots and recurring seller availability |
| Saved items and alerts | Wishlist, recently viewed, saved searches, price alerts and notifications |
| Recommendations | Personalised suggestions (off unless the student turns them on) and textbook requests by class |
| Seller tools | Listing drafts, price guidance, duplicate listing and a listing overview |
| Community safety | Report and block users, disputes, a help centre and support tickets |
| Moderation | Moderators can review reports and suspend accounts |
| Settings | Accessibility and appearance options, notification and privacy preferences |
| Login protection | Ten codes per rolling hour, a 60-second resend interval, five incorrect attempts per code and ten across codes; network and process limits also apply |

## Tech stack

- **Front end:** HTML, CSS and JavaScript (no framework)
- **Back end:** Node.js with Express
- **Database:** PostgreSQL (plain SQL, our own schema)
- **Other libraries:** `pg`, `cookie-parser`, `dotenv`, `multer` (photo uploads), `@ericblade/quagga2` (barcode scanning), `nodemailer` (email codes), `sharp` (image normalisation)

## Setup

You need **Node.js** (22, 24 or 26; CI targets 26), **PostgreSQL** (15 or newer) and **Git** or **GitHub Desktop**.

### 1. Get the code

Clone this repo with GitHub Desktop, or run:

```
git clone https://github.com/casjack00-boop/Unimarket.git
cd Unimarket
npm ci
```

### 2. Create a new, empty database

Open **SQL Shell (psql)** and log in as the `postgres` user, then run:

```sql
CREATE USER unimarket WITH PASSWORD 'choose-a-password';
CREATE DATABASE unimarket OWNER unimarket;
\c unimarket
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

The last line turns on the search add-on that Browse uses. It needs the `postgres` user, so run it before step 3.

### 3. Create the tables and sample data

Log in to SQL Shell again, this time with **Database:** `unimarket` and **Username:** `unimarket`. Then run these two lines (change the path to where your folder is):

```
\i 'C:/Users/YOURNAME/Documents/GitHub/Unimarket/db/setup.sql'
\i 'C:/Users/YOURNAME/Documents/GitHub/Unimarket/db/seed.sql'
```

`setup.sql` installs the application schema in the required order. Startup separately records incremental migrations. It **only works on a new, empty database**: if it says the schema isn't empty, make a new database instead. `seed.sql` adds 4 sample students and 10 sample listings with photos. Run the seed script only once, and only for an empty local demonstration database. Do not seed a CI or production database.

Use forward slashes `/` in the path.

### 4. Add your settings file

Create a file named `.env` in the main project folder:

```
DATABASE_URL=postgres://unimarket:choose-a-password@localhost:5432/unimarket
PORT=3000
NODE_ENV=development
```

To email the login codes, add a Gmail account and its 16-letter **app password** (no spaces):

```
GMAIL_USER=yourapp@gmail.com
GMAIL_APP_PASSWORD=abcdefghijklmnop
```

For local testing, set `UNIMARKET_MAIL_MODE=console` to print codes in the server window without sending email. Otherwise Gmail is selected when both credentials are present; Resend is also supported. An incomplete configuration without a working provider fails rather than printing codes. Production requires email delivery and rejects console mode.

Production also requires `UNIMARKET_CODE_SECRET`, a private 32-byte random key encoded as 64 hexadecimal characters. Generate it locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and store it in the deployment secret manager or ignored `.env`. Never commit it. Production startup rejects a missing or invalid key. Keep the same key across app instances and restarts; rotating it invalidates outstanding codes but does not invalidate existing sessions. Development without a configured key uses a random process-local key. Pending codes from older versions or a development restart must be requested again.

Authentication throttles count valid-format requests before database access: per transport peer, 60 code requests and 200 verification submissions per 10 minutes; per process, 120 code requests and 600 verification submissions per minute. Each account may request ten codes per rolling hour with a 60-second minimum interval. Each code expires after ten minutes and permits five incorrect attempts; across resends, ten incorrect attempts per account are allowed using a conservative 70-minute window based on code issuance time. Both requesting and verifying are blocked when that account budget is exhausted. Attempts persist in PostgreSQL across restarts and successful sign-ins; existing sessions are unaffected. Excess requests receive HTTP 429 with a Retry-After header. IPv6 /64 addresses share a counter; forwarded headers are not trusted. These bounded in-memory counters reset on restart and are not shared across replicas. Production uses the validated local HTTPS proxy boundary described in [production configuration](docs/production-configuration.md); shared network-level rate limiting across replicas remains a deployment concern. Shared campus networks may require tuning. Expired codes older than 24 hours are pruned for the issuing account on successful code issuance; global retention maintenance is separate.

**Never commit `.env`.** It holds your passwords. `.gitignore` already keeps it, `node_modules` and `uploads` out of GitHub.

### 5. Start the server

```
node --watch server/index.js
```

Open **http://localhost:3000**. `--watch` restarts the server when you save a file.

### 6. Log in

Enter a UT Tyler email on the login page. With Gmail set up, the 6-digit code arrives by email (check Junk if it doesn't show up). In console mode, it prints in the server terminal instead of sending email:

```
[DEV] Verification code for you@patriots.uttyler.edu: 123456
```

## Project structure

```
db/
  setup.sql         runs every table script below in order (new database only)
  schema.sql        users, codes, sessions, listings, photos, ratings, roommate posts
  messaging.sql     conversations and messages (plus message-replies.sql)
  isbn.sql          ISBN column for textbook listings
  *.sql             offers, meetups, notifications, safety, reputation, support and more
  seed.sql          4 sample students, 10 sample listings and their photos
server/
  index.js          starts Express and connects all the routes
  db.js             PostgreSQL connection
  mail.js           emails the login codes (Gmail)
  requireUser.js    login check used by protected routes
  isbn.js           ISBN-10 / ISBN-13 validation
  routes/           auth, listings, photos, ratings, profiles, messages, books, roommates,
                    transactions, notifications, safety, moderation, support and more
public/             every page (HTML, CSS, JS) and images
test/               automated tests (run with npm test)
docs/               QA checklist and feature notes
uploads/            photos students upload (not committed)
```

## Testing and continuous integration

Run these commands from the repository root (Terminal B — Development):

```sh
npm run check:syntax
npm test
npm run audit:security
```

GitHub Actions runs four independent checks: Node.js regression, PostgreSQL integration, Dependency security and Browser regression. The browser job runs the complete isolated layout and synthetic interaction suite; it does not start the application or use a database. The database job installs a fresh schema without sample data, runs the rollback-only SQL suite and executes all seven live API scripts against a supervised server. It uses a disposable PostgreSQL 17 service, console email and temporary upload storage; no personal credentials are required.

See [continuous integration](docs/continuous-integration.md) for isolation, local testing, failure diagnosis and hosted acceptance, and [quality gates](docs/ci-quality-gates.md) for repository-owner configuration. The workflow does not deploy, merge or enforce branch protection by itself.

## Security

- SQL uses parameterised values and allowlisted query fragments; this is a defence against injection, not an exhaustive security assessment.
- Login tokens are stored hashed (SHA-256), never in plain text.
- Only the owner can edit, sell or remove a listing or roommate post.
- Only the two people in a conversation can read it.
- User text is rendered safely, and the application enforces a Content Security Policy; these controls do not replace security testing.
- Every form is checked again on the server, and the database has CHECK and UNIQUE rules as a backup.
- Photo uploads accept bounded JPG, PNG and WebP inputs (5 MiB each, three per listing), decode and re-encode them as WebP and remove metadata.
- Login codes are account-bound and keyed-hashed, with the throttling rules described above.
- Suspended accounts are logged out and blocked.
- At the accepted Package S checkpoint, 387 Node.js tests, 134 syntax checks and 1,063 browser checks passed locally; all four hosted CI jobs were reported passing. See [release notes](docs/release-notes.md) for the evidence and scope.

## Known limitations

- An isolated Render staging deployment has been validated; no public production release has been approved. The "Get the app" QR code remains a placeholder.
- Live barcode scanning needs HTTPS or localhost. Browser acceptance of ISBN scanning, photograph scanning and PWA offline behaviour remains outstanding.
- Staging HTTPS and hosted functionality have been verified within the documented scope. Real email delivery, durable upload storage, production-specific PostgreSQL TLS and encrypted off-site backups still require validation. See [production configuration](docs/production-configuration.md) and the [deployment and rollback runbook](docs/deployment-runbook.md).
- Automated browser tests use synthetic fixtures, not comprehensive authenticated end-to-end coverage; physical-device testing and formal accessibility certification are outstanding.

## Release and handover

- [Release notes and acceptance evidence](docs/release-notes.md)
- [Technical and maintenance handover](docs/maintenance-handover.md)
- [Deployment and rollback runbook](docs/deployment-runbook.md)
- [Render staging setup and troubleshooting](docs/render-staging.md)
- [Browser testing](docs/browser-testing.md) and [CI quality gates](docs/ci-quality-gates.md)

Use the agreed release revision and revalidate before requesting review. Historical package notes are not instructions to replay migrations on a populated database.

## Team

| Name | Built |
|---|---|
| Cassidy | Project setup, landing page, sign-up and login, emailed login codes, seller ratings, roommate finder, listing photos, bug fixes and merging everyone's work |
| Tay | Item page and sample data |
| Kenny | Photo uploads |
| Cade | Browse, search and filters |
| Alaiya | Post an Item and My Listings |
| Gia | Profiles, messaging, ISBN lookup, offers and reservations, safety and moderation, settings, notifications and automated tests |

UT Tyler student project. Not an official university service.
