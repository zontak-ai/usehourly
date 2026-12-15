import { sqliteWorld } from "../billed-world";

/**
 * u1 (on top of sqliteWorld's e2: 120 min on p1 'Website' at 10000/h, unpaid invoice inv1):
 *  - Acme c1: p1 e3 90 min on paid inv2 (15000), e5 25 min unbilled (4167), e8 60 min in 2026-03 unbilled (10000);
 *    non-billable project p3 'Support' e6 60 min (0 cents).
 *  - Birch c2: p2 'Logo' at 6000/h, e4 45 min unbilled (4500), e9 200 min in 2025-06 on paid inv3 (20000).
 *  - e7 100 min on 2026-10-21, a non-billable day: never counted.
 * u2: client 'Zed', p9 at 3000/h, e20 90 min unbilled in 2026-10 (4500). u3: an account with nothing.
 */
export function totalsWorld() {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO auth_users (id, name, email, password_hash) VALUES ('u3', 'Ny', 'ny@x.invalid', 'x');
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u1', 'Birch');
     INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Zed');
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c2', 'Logo', 6000, 1);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p3', 'u1', 'c1', 'Support', 10000, 0);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Zed site', 3000, 1);
     INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
       total_minutes, total_cents, snapshot, search_text, paid_date)
       VALUES ('inv2', 'u1', 'c1', 'Acme', 'INV-2026-005', '2026-10-15', '2026-10-10', '2026-10-10', 90, 15000, '{}', '', '2026-10-20');
     INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
       total_minutes, total_cents, snapshot, search_text, paid_date)
       VALUES ('inv3', 'u1', 'c2', 'Birch', 'INV-2025-001', '2025-06-30', '2025-06-10', '2025-06-10', 200, 20000, '{}', '', '2025-07-01');
     INSERT INTO non_billable_days (user_id, date) VALUES ('u1', '2026-10-21');
     INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, invoice_id, created_at, updated_at) VALUES
       ('e3', 'u1', 'p1', '2026-10-10', 90, '', 'inv2', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z'),
       ('e4', 'u1', 'p2', '2026-10-12', 45, '', NULL, '2026-10-12T10:00:00.000Z', '2026-10-12T10:00:00.000Z'),
       ('e5', 'u1', 'p1', '2026-10-14', 25, '', NULL, '2026-10-14T10:00:00.000Z', '2026-10-14T10:00:00.000Z'),
       ('e6', 'u1', 'p3', '2026-10-05', 60, '', NULL, '2026-10-05T10:00:00.000Z', '2026-10-05T10:00:00.000Z'),
       ('e7', 'u1', 'p2', '2026-10-21', 100, '', NULL, '2026-10-21T10:00:00.000Z', '2026-10-21T10:00:00.000Z'),
       ('e8', 'u1', 'p1', '2026-03-02', 60, '', NULL, '2026-03-02T10:00:00.000Z', '2026-03-02T10:00:00.000Z'),
       ('e9', 'u1', 'p2', '2025-06-10', 200, '', 'inv3', '2025-06-10T10:00:00.000Z', '2025-06-10T10:00:00.000Z'),
       ('e20', 'u2', 'p9', '2026-10-05', 90, '', NULL, '2026-10-05T10:00:00.000Z', '2026-10-05T10:00:00.000Z');`,
  );
  return w;
}
