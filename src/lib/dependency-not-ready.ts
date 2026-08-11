export class DependencyNotReadyError extends Error {
  readonly code = "DEPENDENCY_NOT_READY";

  constructor(message = "A dependência da conversa ainda não está disponível") {
    super(message);
    this.name = "DependencyNotReadyError";
  }
}
