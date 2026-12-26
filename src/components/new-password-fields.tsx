import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** The two boxes for choosing a password, named `password` and `again`; the form that holds them compares them. */
export function NewPasswordFields() {
  return (
    <>
      <div className="grid gap-1.5">
        <Label htmlFor="password">New password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <p className="text-muted-foreground text-xs">At least 8 characters.</p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="again">New password again</Label>
        <Input id="again" name="again" type="password" autoComplete="new-password" minLength={8} required />
      </div>
    </>
  );
}
