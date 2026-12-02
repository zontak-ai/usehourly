-- A client's usual hourly rate, in cents (null = none). Additive and nullable, so the old code keeps working (rollback-safe).
ALTER TABLE "clients" ADD COLUMN "list_rate" INTEGER;
