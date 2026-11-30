export const earlySilenceMs = 300;
export const finalSilenceMs = 1000;
export const lookupSilenceMs = 700;

type Attempt<T> = { controller: AbortController; result?: Promise<T | undefined>; value?: T };

export function createEarlyTranscription<T>() {
  let attempt: Attempt<T> | undefined;

  return {
    start(request: (signal: AbortSignal) => Promise<T>) {
      if (attempt) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const current: Attempt<T> = { controller };
      attempt = current;
      current.result = request(controller.signal).then(value => {
        if (controller.signal.aborted) return undefined;
        current.value = value;
        return value;
      }).catch(() => undefined).finally(() => clearTimeout(timeout));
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
    silenceMs(isLookup: (value: T) => boolean) {
      return attempt?.value !== undefined && isLookup(attempt.value) ? lookupSilenceMs : finalSilenceMs;
    },
  };
}
