// Every failure in this engine carries four things: a stable code, what happened, why, and
// what to do about it. The HTTP layer turns them into a body with the same four fields, so a
// caller never has to read a stack trace to know what went wrong.

export class RyokinError extends Error {
  constructor(code, what, why, fix, status = 400) {
    super(`${code}: ${what}`);
    this.name = 'RyokinError';
    this.code = code;
    this.what = what;
    this.why = why;
    this.fix = fix;
    this.status = status;
  }

  toJSON() {
    return { error: { code: this.code, what: this.what, why: this.why, fix: this.fix } };
  }
}

/** Raised by the parts of the system this distribution does not implement yet. */
export class NotImplementedHere extends RyokinError {
  constructor(code, what, why, fix) {
    super(code, what, why, fix, 501);
    this.name = 'NotImplementedHere';
  }
}
