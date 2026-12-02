-- Credits kept on a client for its next invoice. A row with used_invoice_id NULL is pending; once set, it is used.
-- Additive, and the old code never reads it (rollback-safe). used_invoice_id and from_invoice_id have no foreign key
-- on purpose: deleting an invoice must not delete or change the credits it used or made.
CREATE TABLE "client_credits" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL CHECK ("amount_cents" > 0),
    "reason" TEXT NOT NULL,
    "used_invoice_id" TEXT,
    "from_invoice_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_credits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "client_credits_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "client_credits_pending" ON "client_credits"("user_id", "client_id", "used_invoice_id");
