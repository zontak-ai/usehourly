-- Whether a client's agent, not a person, approved a shared timesheet (issue 879). Additive: every approval so far came
-- from the page's form, so the default is right for the old rows and for what the previous code still writes.
ALTER TABLE "timesheet_shares" ADD COLUMN "approved_by_agent" BOOLEAN NOT NULL DEFAULT false;
