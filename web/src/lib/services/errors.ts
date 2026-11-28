/** A business-rule failure the user can fix (shown and spoken as-is). */
export class ServiceError extends Error {
  constructor(
    public code: "not_found" | "invalid" | "insufficient_stock" | "overpayment" | "inactive",
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function assertPositiveQty(quantity: number, label = "Quantity") {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new ServiceError("invalid", `${label} must be more than zero.`);
}

export function assertPositivePaise(paise: number, label = "Amount") {
  if (!Number.isInteger(paise) || paise <= 0) throw new ServiceError("invalid", `${label} must be more than zero.`);
}
