export const earlySilenceMs = 400;
export const finalSilenceMs = 1000;

export function createEarlyTranscription<T>() {
  let attempt: { controller: AbortController; result: Promise<T | undefined> } | undefined;

  return {
    start(request: (signal: AbortSignal) => Promise<T>) {
      if (attempt) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const result = request(controller.signal).catch(() => undefined).finally(() => clearTimeout(timeout));
      attempt = { controller, result };
    },
    cancel() {
      attempt?.controller.abort();
      attempt = undefined;
    },
    take() {
      const result = attempt?.result;
      attempt = undefined;
      return result;
    },
  };
}
