/**
 * 稳定业务错误码(依据 V1_IMPLEMENTATION_PLAN.md §31)。
 *
 * HTTP status 与业务 code 分离;对外展示友好中文,不泄露内部实现。
 */

export const ErrorCode = {
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  UNKNOWN_SITE: 'UNKNOWN_SITE',
  ASSET_NOT_FOUND: 'ASSET_NOT_FOUND',
  REDEEM_INVALID: 'REDEEM_INVALID',
  REDEEM_EXPIRED: 'REDEEM_EXPIRED',
  REDEEM_LIMIT_REACHED: 'REDEEM_LIMIT_REACHED',
  REDEEM_SCOPE_MISMATCH: 'REDEEM_SCOPE_MISMATCH',
  RATE_LIMITED: 'RATE_LIMITED',
  TICKET_INVALID: 'TICKET_INVALID',
  TICKET_EXPIRED: 'TICKET_EXPIRED',
  TICKET_REVOKED: 'TICKET_REVOKED',
  CACHE_PREPARING: 'CACHE_PREPARING',
  UPSTREAM_UNAVAILABLE: 'UPSTREAM_UNAVAILABLE',
  UPSTREAM_RATE_LIMITED: 'UPSTREAM_RATE_LIMITED',
  ASSET_INTEGRITY_FAILED: 'ASSET_INTEGRITY_FAILED',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class AppError extends Error {
  readonly name = 'AppError';

  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly httpStatus: number = 400,
  ) {
    super(message);
  }
}
