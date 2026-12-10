# Database design (ER diagram)

PostgreSQL 16. Every gym table carries `business_id` (the one Arrow Fitness row), and **Row-Level Security** is on for all
of them, so the API's database login can only see this gym's rows. Trainers are narrowed further by policies that only
let them see members assigned to them. Nothing important is overwritten: a change of trainer, a new workout/diet version,
a renewal and a cancelled bill all add a new row and close or flag the old one.

The diagram (Mermaid; GitHub, VS Code and most Markdown viewers draw it):

```mermaid
erDiagram
  businesses ||--o{ users : "has logins"
  businesses ||--o{ contacts : has
  users ||--o| trainers : "is a trainer"
  contacts ||--o| users : "member login (role client)"
  contacts ||--o| member_profiles : "becomes a member"
  contacts }o--|| pipeline_stages : "inquiry status"
  contacts ||--o{ memberships : buys
  membership_packages ||--o{ memberships : "sold as"
  contacts ||--o{ trainer_assignments : "assigned (history)"
  trainers ||--o{ trainer_assignments : coaches
  memberships ||--o{ payment_transactions : "paid by (part payments)"
  invoices ||--o{ payment_transactions : "paid by"
  invoices ||--|{ invoice_items : contains
  products ||--o{ invoice_items : sold
  products ||--o{ stock_movements : "stock = sum"
  product_categories ||--o{ products : groups
  contacts ||--o{ invoices : "billed to (optional)"
  contacts ||--o{ attendance : visits
  biometric_devices ||--o{ attendance : "punch source"
  contacts ||--o{ workout_plans : "versions"
  workout_plans ||--|{ workout_exercises : lists
  contacts ||--o{ diet_plans : "versions"
  diet_plans ||--|{ diet_plan_meals : lists
  contacts ||--o{ fitness_goals : sets
  contacts ||--o{ member_progress : measured
  employees ||--o{ employee_attendance : marked
  trainers ||--o{ employee_attendance : marked
  memberships ||--o{ notification_logs : "renewal alerts"

  contacts { uuid id PK
    text name
    text phone
    text email
    text source
    uuid stage_id FK }
  member_profiles { uuid contact_id PK
    text member_code "GYM0001"
    text gender
    date date_of_birth
    text medical_notes
    text biometric_ref
    text status "active/inactive" }
  membership_packages { uuid id PK
    text name
    int months
    int days
    bigint price_paise
    bool active }
  memberships { uuid id PK
    uuid contact_id FK
    uuid package_id FK
    date start_date
    date expiry_date
    bigint price_paise "price when sold"
    text status "active/expired/cancelled" }
  payment_transactions { uuid id PK
    text receipt_no "R-0001"
    bigint amount_paise
    text method "cash/upi/card/bank"
    date received_on
    timestamptz voided_at }
  trainer_assignments { uuid id PK
    date assigned_on
    date ended_on "null = current" }
  products { uuid id PK
    text name
    bigint price_paise
    int reorder_level }
  stock_movements { uuid id PK
    int quantity "+in / -out"
    text reason }
  invoices { uuid id PK
    text invoice_no "B-0001"
    bigint total_paise
    timestamptz voided_at }
  attendance { uuid id PK
    date attended_on
    timestamptz entry_at
    timestamptz exit_at
    text source "manual/mock/device" }
  notification_logs { uuid id PK
    text kind "d7/d3/d1/manual"
    text status "queued/sent/failed"
    text dedupe_key "one per member per day" }
```

## How the main ideas are stored

| Idea | How |
|---|---|
| **Person** | One `contacts` row. A person who only inquired has just that row and an inquiry status (`pipeline_stages`: new, contacted, follow_up, trial_booked, joined, lost). Joining adds a `member_profiles` row with the next member ID (`GYM0001`…), made by the `counters` table so two desks can never get the same number. |
| **Money** | Whole **paise** in `bigint` columns (₹10.50 = 1050). No floating point, so totals always add up. |
| **Part payments** | Several `payment_transactions` rows point at one membership or invoice. The pending amount is *price − sum of live payments*, worked out when asked, never typed in. |
| **Cancelling** | A payment or bill is **voided** (`voided_at`, who and why), never deleted. A voided bill puts its stock back by adding a movement. |
| **Stock** | No "stock" column to edit. Stock is the sum of `stock_movements` (receive, sale, adjustment, damaged, bill voided), so every change has a date and a person. |
| **Trainer history** | Assigning a new trainer ends the open `trainer_assignments` row (`ended_on`) and adds a new one. |
| **Plans** | A new workout or diet plan is a new `version` row for that member; older versions stay readable. |
| **Renewals** | A renewal is a new `memberships` row starting when the old one ends (or today if it already ended), so the whole history shows on the profile. The price is copied onto the membership, so changing a package price later never changes old records. |
| **Attendance** | One row per visit with `entry_at` and `exit_at`. Manual check-in, the test device and a real biometric device all write the same table (`source` says which). |
| **WhatsApp alerts** | `notification_logs` is the history of reminders pressed by staff (`kind = manual`). Each row has a unique `dedupe_key`, and the API refuses a second reminder for the same membership within two minutes. |

## Leftovers from the template (not used by the gym)

The project began from a general CRM template, so migrations `001`–`013` still create a few tables this gym never touches
(for example `deals`, `files`, `plans`, subscription and webhook tables). They stay empty and have no screen or API. The
gym tables are all in `014_gym_core.sql` onward. Removing the old ones would mean rewriting the migration history; it was
left alone because it is harmless and risky to change on a working schema.
