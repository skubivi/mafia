import type { CommandError, ErrorCode } from "@mafia/contracts";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function toCommandError(error: unknown): CommandError {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }

  return {
    code: "INTERNAL_ERROR",
    message: "Не удалось выполнить команду",
  };
}
