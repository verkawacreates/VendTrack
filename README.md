[README (1).md](https://github.com/user-attachments/files/37001789/README.1.md)
# VendTrack — Vending Machine Operations System

A full-stack **TypeScript** system for **Administrators**, **Technicians** and **Customers**, featuring machine and stock tracking, mandatory reasons for sensitive changes, an audit log with an admin approval queue, and a public shop page.

Runs locally **in memory** with no setup, connects to **MySQL 8 / MariaDB / TiDB Cloud**, and deploys to **Vercel**.

---

## Table of Contents
1. [Features](#features)
2. [Tech Stack and Project Structure](#tech-stack-and-project-structure)
3. [Quick Start](#quick-start)
4. [How the System Works](#how-the-system-works)
5. [Tutorials](#tutorials)
   - [Admin Workflow](#tutorial-1-admin-workflow)
   - [Technician Workflow](#tutorial-2-technician-workflow)
   - [Customer Workflow](#tutorial-3-customer-workflow)
   - [Connect a Database](#tutorial-4-connect-a-database)
   - [Deploy to Vercel](#tutorial-5-deploy-to-vercel)
6. [Database Schema](#database-schema-12-tables)
7. [Routes and API Reference](#routes-and-api-reference)
8. [Members](#members)

---

## Features
### Roles
- **Administrator:** manages machines, slots, catalog, suppliers, sales, restocks, maintenance, employees and sites; reviews the audit log.
- **Technician:** sees only their own maintenance tickets and submits updates for approval.
- **Customer:** browses active machines and buys from a slot, without logging in.

### Accountability
- Price, slot and machine status changes require a reason (at least 3 characters).
- Technician ticket updates stay **Pending** until an admin approves or rejects them.

### Reports
- Sales per machine, sales per product, low stock, repair costs and sales ledger.
- CSV export and print/PDF.

---

## Tech Stack and Project Structure
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Vite
- **Backend:** Express, TypeScript (tsx)
- **Database:** MySQL 8 / MariaDB / TiDB (`mysql2`), with in-memory fallback
- **Deployment:** Vercel

```
api/index.ts              Vercel serverless entry
server.ts                 Local server (port 3000)
src/
  App.tsx                 Admin layout and navigation
  components/             Admin tabs, shop and technician views
  lib/                    API helper and print reports
  server/
    app.ts                API routes
    auth.ts, techAuth.ts  Admin and technician logins
    audit.ts              Audit log
    db.ts                 MySQL connection and persistence
    store.ts              Business rules
    schemaSql.ts          12-table DDL
    seedData.ts           Sample data
  types/vendtrack.ts      Shared types
```

---

## Quick Start
Requires **Node.js 22+**.

```bash
npm install
npm run dev
```

Open http://localhost:3000. On first run, create the admin password (8+ characters) and **save the recovery code**.
Without a database, data is lost when the server restarts.

---

## How the System Works
### 1. Login
- Passwords are hashed with scrypt.
- The admin can change the username and password in **Account Settings**, or reset a forgotten password with the recovery code.
- Technicians log in at `/technician` using an account set by the admin.

### 2. Business Rules
| Rule | What it enforces |
|---|---|
| BR1 | A machine must be at a valid location |
| BR2 | Slot numbers start at 1 |
| BR3 | Slot quantity cannot exceed capacity |
| BR4 | A product needs a valid category and supplier |
| BR5 | Selling price cannot be lower than cost |
| BR6 | A sale has at least one product |
| BR7 | A sale keeps the price at the time of purchase |
| BR8 | Only active machines sell, and only loaded products |
| BR9 | No selling beyond available stock |
| BR10 | Only Route Drivers restock, with positive quantities |
| BR12 | A machine with an unresolved ticket stays Under Maintenance |
| BR13 | Resolved date cannot be earlier than reported date |
| BR14 | Payment is Cash, Coin, GCash or Card |
| BR15 | Serial numbers, SKUs, names and emails that must be unique are checked |

### 3. Audit Log
| Action | Status |
|---|---|
| Admin changes price, slot or machine status | **Approved** (applied immediately) |
| Technician updates a ticket | **Pending**, then **Approved** or **Rejected** |

---

## Tutorials
### Tutorial 1: Admin Workflow
1. Log in as the admin.
2. Add sites and employees in **Team & Sites**.
3. Add categories, suppliers and products in **Catalog & Supply**.
4. Register machines and fill slots in **Machines & Slots**.
5. Record sales, restocks and maintenance tickets.
6. Approve or reject technician changes in **Audit Log**.
7. Export reports in **Reports & Schema**.

### Tutorial 2: Technician Workflow
1. The admin sets your login in **Team & Sites**.
2. Log in at `/technician`.
3. Choose a ticket, enter the repair cost, mark the status and give a reason.
4. Wait for the admin's approval.

### Tutorial 3: Customer Workflow
1. Open `/shop`.
2. Choose a machine and a slot.
3. Choose a quantity and payment method, then buy.

### Tutorial 4: Connect a Database
Set these in `.env` (local) or in your host's environment variables:

```
DATABASE_URL=mysql://user:password@host:3306/vendtrack_db
SESSION_SECRET=a-long-random-string
```

- You can use `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` instead of `DATABASE_URL` (useful for XAMPP).
- `DB_SSL` defaults to on for remote hosts.
- Tables are created on startup, and sample data loads if the database is empty.

Optional: `ADMIN_USERNAME` and `ADMIN_PASSCODE` set the admin login from the environment.

### Tutorial 5: Deploy to Vercel
1. Push the repository to GitHub.
2. Import it in Vercel.
3. Add `DATABASE_URL` and `SESSION_SECRET`.
4. Deploy, then open `/api/health` to confirm the database is connected.

---

## Database Schema (12 Tables)
| Table | Purpose | Key |
|---|---|---|
| LOCATION | Sites where machines are placed | location_id |
| MACHINE | Vending machines | machine_id |
| CATEGORY | Product categories | category_id |
| SUPPLIER | Product suppliers | supplier_id |
| PRODUCT | Items sold | product_id |
| EMPLOYEE | Staff and their roles | employee_id |
| MACHINE_SLOT | Stock per machine slot | machine_id, slot_no |
| RESTOCK | Restocking visits | restock_id |
| RESTOCK_ITEM | Products added per visit | restock_id, product_id |
| SALE | Sales transactions | sale_id |
| SALE_ITEM | Products per sale | sale_id, product_id |
| MAINTENANCE | Repair tickets | maintenance_id |

App support tables, outside the ERD: `app_settings` (logins) and `app_audit_log` (audit log).

---

## Routes and API Reference
### Pages
| Path | Access |
|---|---|
| `/` | Admin |
| `/technician` | Technician |
| `/shop` | Public |

### Main Endpoints
| Endpoint | Access | Description |
|---|---|---|
| `GET /api/health` | Public | Server and database status |
| `POST /api/auth/login` | Public | Admin login |
| `POST /api/tech/login` | Public | Technician login |
| `GET /api/shop/machines` | Public | Active machines |
| `POST /api/shop/purchase` | Public | Buy from a slot |
| `GET /api/dashboard` | Admin | All dashboard data |
| `POST /api/sales`, `/api/restocks`, `/api/maintenance` | Admin | Record operations |
| `GET /api/logs` | Admin | Audit log |
| `POST /api/logs/:id/review` | Admin | Approve or reject |
| `GET /api/export/:type` | Admin | CSV export |
| `POST /api/reset` | Admin | Reset to sample data (erases current data) |
| `GET /api/tech/tickets` | Technician | Own tickets |
| `PATCH /api/tech/tickets/:id` | Technician | Submit an update for approval |

---

## Members
- Alexandra Nicole Duyan
- Eliza Denise Noble
- Johnver Ordeniza
- Troy Gian Tumampoc
- Nathan Zabala
