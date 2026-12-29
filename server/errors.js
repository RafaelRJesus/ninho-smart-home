/** Erro esperado: a mensagem pode ser mostrada para quem está usando o app. */
export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
