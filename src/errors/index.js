class HttpError extends Error {
  constructor(message) {
    super(message);
    this.name = new.target.name;
  }
}

export class ValidationError extends HttpError {
  status = 400;
}

export class UnauthorizedError extends HttpError {
  status = 401;
}

export class ForbiddenError extends HttpError {
  status = 403;
}

export class NotFoundError extends HttpError {
  status = 404;
}

export class ConflictError extends HttpError {
  status = 409;
}

export class ExternalServiceError extends HttpError {
  status = 502;
}
