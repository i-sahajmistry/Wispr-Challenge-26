// Indian mobile numbers: shared by the forms (instant feedback) and the services (the real check).

/** "98390 12345", "+91 98390-12345", "098390 12345" → "+91 98390 12345"; null when it is not a valid mobile. */
export function normalizeMobile(input: string | null | undefined): string | null {
  let d = (input ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : null;
}
