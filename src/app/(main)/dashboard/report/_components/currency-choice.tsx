/** The picker and the note for clients billed in more than one currency, shared by the Totals views. */
export function CurrencySelect({
  value,
  currencies,
  onChange,
}: {
  value: string;
  currencies: readonly string[];
  onChange: (currency: string) => void;
}) {
  return (
    <select
      aria-label="Currency"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="border-input bg-card dark:bg-input/30 h-10 rounded-lg border px-2 sm:order-first"
    >
      {currencies.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );
}

export function OneCurrencyNote({ currency }: { currency: string }) {
  return (
    <p className="bg-muted/60 rounded-lg px-3 py-2 text-sm">
      Showing the clients billed in <strong>{currency}</strong>. Your other currencies have their own figures: pick one
      above. Amounts in different currencies are never added together.
    </p>
  );
}
