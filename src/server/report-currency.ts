import { CURRENCY_CODES, type CurrencyCode } from "@/lib/money";

/**
 * Which one currency a summary shows, given the currencies that have money in it. Amounts in different currencies are
 * never added together. Returns the asked-for currency when there is one, else the account's when it has money (or when
 * nothing has), else the first used one; `currencies` lists the used ones in CURRENCY_CODES order, or just `currency`
 * when none is used.
 */
export function chooseCurrency(
  used: Set<CurrencyCode>,
  accountCurrency: CurrencyCode,
  requested?: CurrencyCode,
): { currency: CurrencyCode; currencies: CurrencyCode[] } {
  const currencies = CURRENCY_CODES.filter((c) => used.has(c));
  const currency: CurrencyCode =
    requested ?? (used.size === 0 || used.has(accountCurrency) ? accountCurrency : currencies[0]);
  return { currency, currencies: currencies.length > 0 ? currencies : [currency] };
}
