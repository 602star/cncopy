'use client';

/**
 * 轻量客户端表单校验工具(不依赖 zod 运行时,避免与 server 侧 schema 冲突)。
 *
 * 用法:
 *   const errors = validateFields(form, [
 *     req('name', '项目名称'),
 *     pattern('key', '项目 Key', /^[a-z0-9-]+$/, '只能包含小写字母、数字、连字符'),
 *     int('quantity', '码数量'),
 *   ]);
 *   if (Object.keys(errors).length > 0) { setErrors(errors); return; }
 */

export type FieldErrors = Record<string, string>;

export interface Validator {
  field: string;
  label: string;
  test: (value: string) => string | null;
}

/** 必填校验。 */
export function req(field: string, label: string): Validator {
  return {
    field,
    label,
    test: (value) => (!value || !value.trim() ? `${label}不能为空` : null),
  };
}

/** 正则校验。 */
export function pattern(
  field: string,
  label: string,
  regex: RegExp,
  hint: string,
): Validator {
  return {
    field,
    label,
    test: (value) => {
      if (!value || !value.trim()) return null;
      return regex.test(value.trim()) ? null : `${label}${hint ? `:${hint}` : '格式不正确'}`;
    },
  };
}

/** 整数校验(可空,填写时校验)。 */
export function int(field: string, label: string): Validator {
  return {
    field,
    label,
    test: (value) => {
      if (!value || !value.trim()) return null;
      return Number.isInteger(Number(value)) ? null : `${label}必须是整数`;
    },
  };
}

/** 正数校验(可空,填写时校验)。 */
export function positive(field: string, label: string): Validator {
  return {
    field,
    label,
    test: (value) => {
      if (!value || !value.trim()) return null;
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? null : `${label}必须是正数`;
    },
  };
}

/** 对一组表单字段运行校验,返回字段级错误映射。 */
export function validateFields(
  values: Record<string, unknown>,
  validators: Validator[],
): FieldErrors {
  const errors: FieldErrors = {};
  for (const v of validators) {
    const raw = values[v.field];
    const value = raw === null || raw === undefined ? '' : String(raw);
    const msg = v.test(value);
    if (msg) errors[v.field] = msg;
  }
  return errors;
}
