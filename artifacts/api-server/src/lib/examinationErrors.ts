export type ExaminationErrorCode =
  | "validation"
  | "not_found"
  | "forbidden"
  | "conflict"
  | "locked";

const STATUS_BY_CODE: Record<ExaminationErrorCode, number> = {
  validation: 400,
  not_found: 404,
  forbidden: 403,
  conflict: 409,
  locked: 403,
};

/** A domain error whose message is safe to show to the person using the API. */
export class ExaminationError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;
  constructor(
    readonly code: ExaminationErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ExaminationError";
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}
