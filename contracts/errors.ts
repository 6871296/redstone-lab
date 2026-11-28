export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode: number = 500,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const Errors = {
  forbidden: (message: string) => new AppError("FORBIDDEN", message, 403),
  notFound: (message: string) => new AppError("NOT_FOUND", message, 404),
  unauthorized: (message: string) => new AppError("UNAUTHORIZED", message, 401),
};
