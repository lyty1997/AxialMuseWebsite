export class RequestError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.status = status;
    this.body = {code, ...details};
  }
}

export function check(condition, status = 422, code = 'INVALID_INPUT', details) {
  if (!condition) throw new RequestError(status, code, details);
}

export function fields(value, required, optional = []) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key)),
  400, 'INVALID_FIELDS');
}
