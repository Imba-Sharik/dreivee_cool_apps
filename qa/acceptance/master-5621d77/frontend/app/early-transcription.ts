const defaultEarlySilenceMs = 200;
export const finalSilenceMs = 1000;
export const lookupSilenceMs = 700;

export function earlyPauseMs(mimeType: string, search: string) {
  const params = new URLSearchParams(search);
  if (!mimeType.startsWith("audio/webm") || params.get("early_stt") === "0") return undefined;
  const override = params.get("early_ms");
  return override === "140" || override === "200" || override === "300" ? Number(override) : defaultEarlySilenceMs;
}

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
