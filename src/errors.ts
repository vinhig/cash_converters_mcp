export type ErrorCode =
  | "NOT_FOUND"
  | "BLOCKED"
  | "TIMEOUT"
  | "NETWORK"
  | "HTTP_ERROR"
  | "PARSE_ERROR"
  | "INVALID_FILTER"
  | "INVALID_INPUT";

export class CashConvertersError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly status?: number;

  constructor(code: ErrorCode, message: string, options: { hint?: string; status?: number } = {}) {
    super(message);
    this.name = "CashConvertersError";
    this.code = code;
    this.hint = options.hint;
    this.status = options.status;
  }

  toJSON(): { code: ErrorCode; message: string; hint?: string } {
    return { code: this.code, message: this.message, ...(this.hint ? { hint: this.hint } : {}) };
  }
}

export function isCashConvertersError(value: unknown): value is CashConvertersError {
  return value instanceof CashConvertersError;
}
