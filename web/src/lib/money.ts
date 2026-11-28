// Money is integer paise everywhere; convert only at the edges. Shared by browser and server.

export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** quantity × unit price, rounded to the nearest paisa (e.g. 0.75 kg × ₹46.00 = ₹34.50). */
export function lineTotalPaise(quantity: number, unitPricePaise: number): number {
  return Math.round(quantity * unitPricePaise);
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

/** ₹1,23,456.50 (Indian digit grouping); whole rupees drop the ".00". */
export function formatINR(paise: number): string {
  return paise % 100 === 0 ? inrWhole.format(paise / 100) : inr.format(paise / 100);
}

/** Quantities are numeric(12,3): keep three decimals at most, e.g. 1.25 kg. */
export function roundQty(quantity: number): number {
  return Math.round(quantity * 1000) / 1000;
}
