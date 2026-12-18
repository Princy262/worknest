# WorkNest

[![Tests](https://github.com/Princy262/worknest/actions/workflows/test.yml/badge.svg)](https://github.com/Princy262/worknest/actions/workflows/test.yml)

A **hierarchical employee management system** with role-based and hierarchy-based access control, built with the MERN stack. Every person sees and manages only what their position in the company allows, and each company's data is fully isolated from every other company.

**Live demo:** https://worknest-sooty.vercel.app
Click "Try as Company Head" on the login page to explore without an account.

> The backend runs on a free plan and goes to sleep when idle, so the first load after a quiet period can take up to a minute. The app shows a "waking the server up" message while it starts, and is fast again afterwards. Accounts are created by an administrator, so there is no public sign-up. To explore every role, run the project locally with the sample data (see below).

## Hierarchy

```text
Platform Owner  (belongs to no company)
      |
      +-- Company
             +-- Company Head
                    +-- Department Head
                           +-- Team Manager
                                  +-- Employee
```

## Roles and access

| Role | Can see | Can create |
|---|---|---|
| `PLATFORM_OWNER` | Company list only. No employee data. | Companies and their Company Heads |
| `COMPANY_HEAD` | Entire own company | Dept Heads, Team Managers, Employees, departments, teams |
| `DEPT_HEAD` | Own department, its teams and people | Team Managers and Employees in own department, teams |
| `TEAM_MANAGER` | Own team and its people | Employees in own team |
| `EMPLOYEE` | Own profile only | Nobody |

## Features

- **No public sign-up.** Every account is created by someone above that person.
- **Server-made usernames:** first name + employee ID (for example `Rahul123`).
- **Temporary passwords** from a built-in generator (secure randomness, adjustable length and character groups), shown once, with a **forced password change** on first login.
- **Forgot password:** an emailed link that works once and expires after 15 minutes. The new password must differ from the current one, and the answer is identical whether or not the account exists.
- **Password reset by a manager:** managers can reset the password of anyone below them, and the Platform Owner can reset a Company Head's. The person must choose a new password at their next login.
- **Sessions end when a password changes:** any older login stops working, after a reset or a change.
- **Self-service profile:** employees edit their own contact information and password. Everything else is locked.
- **Search, filters and paging** that always respect the viewer's scope, plus direct profile lookups that return "not found" outside it.
- **A different menu and dashboard for each role.**
- **Multi-company support** with full data isolation, and the ability to deactivate a whole company.
- **Security basics:** JWT in HTTP-only cookies, bcrypt hashing, rate-limited login and reset routes, helmet headers.
- **Polish:** responsive layout with a mobile menu, session-expiry handling, a friendly cold-start screen, and a 404 page.
- **Audit log:** the Company Head can see who added, changed, deactivated or reset whom, and when, with search, action and date filters. Entries cannot be edited or deleted, and no password is ever recorded.
- **Promotions, demotions and transfers:** Company Heads and Department Heads can change someone's role, department or team within strict rules. Empty positions are freed, reporting lines are recalculated, every change is recorded in the audit log, and each person has a position history.
- **Try it without an account:** a "Just looking around? Try the demo" button on the login page opens a choice of four roles in a sandbox company with made-up people. Each role sees only what its position allows. The sandbox is isolated from real companies, has no passwords or email, caps its size, protects its four demo accounts, and rebuilds itself daily.

## Screens

| Screen | Who |
|---|---|
| Login, Forgot password, Reset password, Change password | Everyone |
| Dashboard, My Profile | Everyone (Employees go straight to My Profile) |
| Employees: search, filter, add, edit, change position, deactivate, reset password | Company Head, Dept Head, Team Manager |
| Departments: create, rename, delete, see heads and teams | Company Head |
| Teams: create, rename, delete, see managers | Company Head, Dept Head |
| Company: organization details and totals | Company Head |
| Companies: create with a Company Head, edit, activate, deactivate, reset a head's password | Platform Owner |
| Audit log: filter by action, person and date | Company Head |

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React, Vite, Tailwind CSS, React Router, Redux Toolkit, Axios, lucide-react |
| Backend | Node.js, Express, JWT, bcryptjs, helmet, express-rate-limit, morgan, cors, cookie-parser |
| Database | MongoDB Atlas, Mongoose |
| Email | Brevo (HTTPS email API) |
| Testing and CI | Vitest, Supertest, MongoDB Memory Server, GitHub Actions |
| Hosting | Vercel (frontend), Render (backend) |

## Testing

The backend has **1041 automated tests**. They use Vitest and Supertest against an in-memory MongoDB, so no real database, secret or email service is touched. They check, role by role:

- who can open whose profile, and who appears in each person's list, including search and filter tricks
- who can edit, deactivate and reset whom, and that every blocked attempt changes nothing
- that nobody can create a role at or above their own, or place someone in another company
- login, the forced password change, and changing a password
- the whole forgot-password flow: single-use and expiring links, hashed tokens, rate limits, and older sessions ending
- departments and teams: who may see, create, rename and delete them, and that other departments and companies cannot be touched
- the Platform Owner: creating a company together with its head (and undoing it when the head cannot be created), deactivating a company, resetting a Company Head's password, and never reaching any company's data
- the audit log: every action leaves one correct entry, no secret is stored, blocked attempts leave none, and only a Company Head can read it, only for their own company
- promotions, demotions and transfers: who may change whom, vacant-position rules, reporting lines, immediate effect on the person's login, and the history.

```bash
cd backend
npm test
```

The same tests run automatically on every push through GitHub Actions (see the badge at the top).

## Getting started

### Requirements

- Node.js 22 (LTS)
- A MongoDB Atlas cluster (the free tier works) with a database user, and your IP address allowed

### Setup

```bash
git clone https://github.com/Princy262/worknest.git
cd worknest

# backend
cd backend
npm install
cp .env.example .env      # then fill in your own values

# frontend
cd ../frontend
npm install
```

### Run (two terminals)

```bash
# Terminal 1: API on http://localhost:5000
cd backend
npm run seed               # creates the Platform Owner (once)
npm run seed -- --sample   # optional: also creates a sample company for testing
npm run dev

# Terminal 2: app on http://localhost:5173
cd frontend
npm run dev
```

In development, Vite forwards every `/api` request to the backend on port 5000, so no frontend configuration is needed.

Without the email settings below, "Forgot password" still works locally: the reset link is printed in the backend terminal instead of being emailed.

### Sample logins (local only, after `npm run seed -- --sample`)

All sample users have the password `Sample@1234`. The sample company must never be created on a public server.

| Role | Email |
|---|---|
| Company Head | `companyhead@sample.com` |
| Dept Head (Technology) | `tech.head@sample.com` |
| Team Manager (Frontend) | `frontend.manager@sample.com` |
| Employee | `employee.a@sample.com` |

Try logging in as the Frontend Manager and confirm that the Backend team's employees (D, E and F) are invisible to them.

## Environment variables (backend)

Copy `backend/.env.example` to `backend/.env`.

| Name | Purpose |
|---|---|
| `PORT` | Port for the API (default 5000). Hosting platforms set it automatically. |
| `NODE_ENV` | `development` locally, `production` when deployed |
| `MONGO_URI` | MongoDB Atlas connection string, ending in the database name |
| `JWT_SECRET` | Long random secret for signing login tokens. Use a different one in production. |
| `JWT_EXPIRES_IN` | How long a login lasts (for example `1d`) |
| `CLIENT_URL` | Address of the frontend. Reset links are built from it. |
| `TRUST_PROXY_HOPS` | Production only: how many proxy addresses to skip when finding the visitor's real address, so the rate limiter counts each visitor separately |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | Email sending for password reset. The sender address must be verified with the email provider. Required in production. |
| `PLATFORM_OWNER_NAME`, `_EMAIL`, `_USERNAME`, `_PASSWORD` | Used only by `npm run seed` to create the first account |

The frontend needs no environment variables.

## Project structure

```text
backend/
+-- app.js          the Express app (used by the server and by the tests)
+-- server.js       entry point: connects to the database and starts listening
+-- config/         database connection
+-- models/         Company, User, Department, Team
+-- controllers/    auth, platform, user, department, team logic
+-- routes/         URL to controller mapping
+-- middleware/     authentication, roles, errors, rate limiting
+-- utils/          constants, access scope rules, token, username, password and email helpers
+-- seeds/          seed script
+-- scripts/        one-off scripts (for example sending a test email)
+-- tests/          automated tests and their helpers

frontend/
+-- vercel.json     forwards /api to the backend and serves the React app
+-- src/
    +-- api/            Axios setup
    +-- app/            Redux store
    +-- features/       auth, dashboard, employees, departments, teams, companies
    +-- components/     shared pieces (sidebar, modals, form fields, password generator...)
    +-- pages/          full screens
    +-- routes/         protected routes
    +-- utils/          formatting, password generator, debounce

.github/workflows/test.yml    runs the backend tests on every push
```

## API overview

All routes start with `/api`. Request and response bodies are JSON.

### Auth

| Method | Route | Access | Purpose |
|---|---|---|---|
| POST | `/auth/login` | Public | Log in with `identifier` (email or username) and `password` |
| POST | `/auth/logout` | Public | Clear the login cookie |
| GET | `/auth/me` | Logged in | Current user |
| PUT | `/auth/change-password` | Logged in | `currentPassword`, `newPassword` |
| POST | `/auth/forgot-password` | Public | Email a single-use reset link (valid 15 minutes). The answer is the same whether or not the account exists. |
| POST | `/auth/reset-password` | Public | Set a new password with the emailed `token` and `newPassword` |

### Platform (Platform Owner only)

| Method | Route | Purpose |
|---|---|---|
| GET | `/platform/companies` | List companies |
| POST | `/platform/companies` | Create a company and its Company Head |
| PUT | `/platform/companies/:id` | Rename, change domain, activate or deactivate |
| POST | `/platform/companies/:id/reset-head-password` | New temporary password for the Company Head |

### Users

| Method | Route | Access | Purpose |
|---|---|---|---|
| GET | `/users` | Heads and managers | List, search and filter (`search`, `department`, `team`, `role`, `employmentStatus`, `page`, `limit`) |
| GET | `/audit` | Company Head | List entries (`search`, `action`, `targetType`, `actor`, `target`, `from`, `to`, `page`, `limit`) |
| POST | `/users` | Heads and managers | Create a user below your own role |
| PUT | `/users/me` | Any user | Update your own contact info |
| GET | `/users/:id` | In scope | View one profile |
| PUT | `/users/:id` | Heads and managers | Update a user below you |
| DELETE | `/users/:id` | Heads and managers | Deactivate a user below you |
| POST | `/users/:id/reset-password` | Heads and managers | New temporary password for a user below you |
| PUT | /users/:id/position | Company Head, Dept Head | Promote, demote or transfer a person below you |
| GET | /users/:id/history | Anyone who may see that person | Joined, promoted, demoted and transferred entries |

### Departments

| Method | Route | Access |
|---|---|---|
| GET | `/departments`, `/departments/:id` | Company Head, Dept Head (own) |
| POST, PUT, DELETE | `/departments`, `/departments/:id` | Company Head |

### Teams

| Method | Route | Access |
|---|---|---|
| GET | `/teams`, `/teams/:id` | Company Head, Dept Head (own department), Team Manager (own team) |
| POST, PUT, DELETE | `/teams`, `/teams/:id` | Company Head, Dept Head (own department) |

## Security notes

- Access rules are enforced on the server, never only in the interface, and the automated tests check them against every role.
- `role`, `company` and `username` are decided by the server and never trusted from the request body.
- Requests for records outside your scope return 404, so IDs cannot be probed.
- Passwords are hashed with bcrypt and never returned. Temporary passwords are shown once and never stored in plain text.
- Reset links carry a random token. Only its hash is stored, it works once, and it expires after 15 minutes.
- "Forgot password" gives the same answer for existing, unknown, inactive and switched-off accounts, and it is rate limited per account and per address.
- Changing or resetting a password ends every older login session.
- Login and password routes are rate limited, and the limiter identifies visitors by their real address behind the hosting proxies.
- The login cookie is HTTP-only. In production, the frontend host forwards `/api` to the backend, so the browser only ever talks to one address and the cookie stays first-party.

## Deployment

| Part | Where |
|---|---|
| Frontend | Vercel. `frontend/vercel.json` forwards `/api` requests to the backend and sends every other address to the React app. |
| Backend | Render (free web service). It sleeps after a quiet period, so the first request can take about a minute. |
| Database | MongoDB Atlas, using a separate production database and user from development |
| Email | Brevo's HTTPS API. The free Render plan blocks SMTP ports, so a web API is used instead. |
| Tests | GitHub Actions runs the backend tests on every push and pull request |

```text
Browser -> Vercel (React app)
Browser -> Vercel /api/... -> Render (Express API) -> MongoDB Atlas
                                      |
                                      +-> Brevo (password reset emails)
```

Every push to `main` redeploys the frontend and the backend automatically.

## Known limitations

- New accounts gets a temporary password that the creator sees once and shares by hand. Email is used only for password reset.
- Reset emails are sent from a free plan and may land in the spam folder.
- The free hosting plans cause a slow first load after inactivity.

## Planned

These are ideas that are not built yet.

- An "Ask WorkNest" assistant that answers only from data the signed-in person may see
- Emailed invitations for new accounts

## Author

Built by Princy Agarwal ([@Princy262](https://github.com/Princy262)).