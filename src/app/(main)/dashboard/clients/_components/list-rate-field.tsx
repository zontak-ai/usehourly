import { useAccountCurrency } from "@/components/currency-provider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currencySymbol, effectiveCurrency } from "@/lib/money";

/** The client's usual hourly rate, typed in the client's currency. Uncontrolled: read from the form's FormData on save. */
export function ListRateField({ value, currency }: { value: number | null; currency: string | null }) {
  const symbol = currencySymbol(effectiveCurrency(currency, useAccountCurrency()));
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="client-list-rate">Usual rate per hour (optional)</Label>
      <div className="flex items-center gap-2">
        <span className="text-foreground/70 text-sm">{symbol}</span>
        <Input
          id="client-list-rate"
          name="listRate"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          defaultValue={value ? value / 100 : ""}
          className="max-w-40"
        />
      </div>
      <p className="text-foreground/60 text-xs">
        Shown struck through on invoices when it is higher than the project's rate. The rate you bill is set on each
        project.
      </p>
    </div>
  );
}
