# Universal Gym Management by BondTech

The admin app supports independent gym workspaces. Members and payments are scoped to a gym in the API. Gym workspaces and owner credentials are created only by a Super Admin. Gym owners add members from their dashboard using the member assistant or the standard form. Customer-facing self-registration is disabled.

## Local setup

Requirements: Node.js 18 or newer and MySQL 8.0.16 or newer. This Windows machine uses a per-user MySQL 8.0.44 installation under `%LOCALAPPDATA%\BondTech\mysql`, with its data in `%LOCALAPPDATA%\BondTech\mysql\data`; the server listens only on `127.0.0.1:3306`.

1. For a new database, run [`mysql-schema.sql`](./mysql-schema.sql). For an existing installation created before the contact/device fields, take a database backup and run [`migrations/001-platform-management.sql`](./migrations/001-platform-management.sql) once. For an existing installation created before member email and gender fields, run [`migrations/002-member-invoice-fields.sql`](./migrations/002-member-invoice-fields.sql) once. Run [`migrations/003-gym-subscriptions.sql`](./migrations/003-gym-subscriptions.sql) once to add subscription billing and the seven-day trial/grace periods, followed by [`migrations/004-subscription-price-default.sql`](./migrations/004-subscription-price-default.sql) once to set the ₹300 monthly default.
2. Copy `.env.example` to `.env` in this folder and set the MySQL connection values for a new environment. Use a dedicated MySQL user with access to `cuboid_gym`; do not use a production root account. Keep `.env` private.
3. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, and `SMTP_FROM` in `.env` to send membership invoices. Set `SMTP_USER` and `SMTP_PASSWORD` when the SMTP provider requires authentication. Keep these values private; Gmail accounts should use an app password, not the normal account password.
4. In this folder, run `npm install`, then start the API with `npm run api`.
5. Bootstrap the first Super Admin by setting `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` in `.env`, then run `npm run bootstrap:platform-admin`. Use a separate email from any gym owner account. Passwords are stored as scrypt hashes.
6. In a second terminal, run `npm run dev -- --port 5173`.
7. Open the Super Admin link below and create each gym with its owner email and temporary password. Give the gym owner those credentials; they sign in at the Gym link.

Set `DEVICE_ENCRYPTION_KEY` in `.env` to a private 64-character hexadecimal key before saving device passwords. Generate a new key with the command in `.env.example`, keep it stable, and store it securely: losing it prevents future decryption of saved device credentials.

## Separate login links

- Gym owners and staff: `http://localhost:5173/gym`
- Super Admin: `http://localhost:5173/super-admin`

The gym page has sign-in only—there is no **Create workspace** option. A gym account cannot enter the Super Admin portal, and a Super Admin account without a gym membership cannot enter a gym workspace. The root admin URL continues to open the gym login. The old customer registration site displays a notice and does not collect data.

The API health check is `http://localhost:3001/api/health`. It reports a database error until MySQL is running, the schema is applied, and the server environment is configured.

## Demo gym and test credentials

To create a repeatable local demo, set `SEED_DEMO_DATA=true`, `DEMO_OWNER_EMAIL`, `DEMO_OWNER_PASSWORD`, `PLATFORM_ADMIN_EMAIL`, and `PLATFORM_ADMIN_PASSWORD` in `.env`, then run `npm run seed:demo`. Passwords must each be at least 12 characters and the two accounts must use different emails. Defaults in `.env.example` are `owner@bondtech.local` and `admin@bondtech.local`; set and keep their passwords privately in `.env`. The command creates **BondTech Test Gym** with four sample members and payments, plus separate Gym Admin and Super Admin accounts. It uses reserved `90000000xx` demo phone numbers; do not use demo data in production.

## MySQL schema

[`mysql-schema.sql`](./mysql-schema.sql) creates a MySQL database with gym workspaces, users, memberships, platform-admin assignments, members, legacy registration-request storage, sessions, and per-gym ID counters. Tenant access is enforced by the API, not database row-level security. Platform Admin accounts are provisioned with the local bootstrap command; public signup cannot create them.

## Super Admin access

Run `npm run bootstrap:platform-admin` once with `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` set. Then sign in at `/super-admin`. From the dashboard, create each gym and its owner login; the temporary password is shown once so it can be shared securely. Gym owners use `/gym`. Public signup and customer registration endpoints are disabled.

The Super Admin can update gym contact/profile details, subscription status, the owner email/password, and device connection settings. The only subscription plans are **Standard** (no biometric hardware) and **Biometric** (face and fingerprint hardware). Resetting an owner's password revokes their active sessions.

Gym subscriptions are billed monthly in INR at ₹300/month by default for both Standard and Biometric. Super Admin can change the Standard price per gym; Biometric remains ₹300/month and the gym supplies its own device. New workspaces receive a seven-day trial. Gym owners can create an invoice and submit a bank/UPI transfer reference from **Subscription & billing**. A Super Admin must independently verify the transfer before access is activated; expired trials and unpaid periods receive a seven-day grace period before workspace API access is paused. Set `SUBSCRIPTION_PAYMENT_INSTRUCTIONS` in the API environment to show your verified payment details to gym owners. This release intentionally uses manual payment verification—there is no payment gateway, automatic recurring charge, or public self-service gym signup.

At admission, gym owners record the member's gender and payment method (UPI or Cash). A membership invoice email is sent after admission when the member email is provided and SMTP is configured. The dashboard reports actual month-over-month changes from stored membership dates instead of fixed growth percentages; it displays no baseline when prior-month data is unavailable.

Gym owners can export their gym's member/payment records to an `.xlsx` file from Member Directory. Super Admins can export the platform gym summary. These downloads are scoped by role; the application does not create scheduled or built-in data backups.

Biometric device settings store the vendor/model, host, port, protocol, username, and an AES-256-GCM-encrypted password. Saving a configuration does not connect to a machine: the device status remains **unverified** until its manufacturer/model protocol is implemented and tested. Supply the actual device vendor and model before enabling hardware attendance integration; an IP address and port alone are not sufficient.

## Existing Excel data

The API does not use or write shared Excel workbooks. After creating the target gym workspace, set `GYM_SLUG` in the server `.env` to that workspace's slug, back up the workbook files, then run `npm run import:excel` once. The importer keeps legacy member IDs, drops fingerprint fields, scopes imported rows to the selected gym, and raises the ID counters to avoid collisions. Rows missing an ID, name, or valid 10-digit phone number are skipped and counted in its output. Resolve any duplicates before importing.

## Deployment notes

- Deploy the API and admin app over HTTPS.
- Configure `APP_ORIGINS` with the exact deployed admin origin. Set `VITE_API_URL` to the API's public URL.
- Keep MySQL private to the API network and restrict its account to the application database. The browser must never connect to MySQL directly.
- Set `TRUST_PROXY=true` only when the API is behind one trusted reverse proxy. The in-memory rate limiter is suitable for a single API instance; use a shared rate-limit store before horizontal scaling.
- Manual monthly subscription invoices and payment verification are supported; automated recurring billing and payment-gateway integration are not included.

## Checks

```sh
npm run test:api
npm run build
```
