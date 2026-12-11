-- The account's token_version when the code was approved, so a password change or logout-all voids the code.
ALTER TABLE "oauth_codes" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0;
