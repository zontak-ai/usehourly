-- Set by a claim of a never-confirmed account that kept its data, cleared when the owner opens or dismisses the
-- question about the invoice details (issue 1302). Additive: the previous code can ignore it.
ALTER TABLE "auth_users" ADD COLUMN "details_check_due" BOOLEAN NOT NULL DEFAULT false;
