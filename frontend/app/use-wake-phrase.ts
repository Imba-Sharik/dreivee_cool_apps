"use client";

import { useEffect, useEffectEvent, useState } from "react";

type RecognitionResult = ArrayLike<{ transcript: string; confidence: number }> & { isFinal: boolean };
type RecognitionPhrase = { phrase: string; boost: number };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  phrases?: RecognitionPhrase[];
  onaudiostart: (() => void) | null;
  onspeechend: (() => void) | null;
  onnomatch: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
  addEventListener(type: string, callback: () => void): void;
};
type PackOptions = { langs: string[]; processLocally: boolean };
type RecognitionConstructor = {
  new(): Recognition;
  available?(options: PackOptions): Promise<"available" | "downloadable" | "downloading" | "unavailable">;
  install?(options: PackOptions): Promise<boolean>;
};
type WakeMode = "off" | "install" | "offer-online" | "local" | "online";

const RUSSIAN = { langs: ["ru-RU"], processLocally: true };
const RETRY_DELAY = 600;
const RELEASE_DELAY = 450;
const HANDOFF_TIMEOUT = 300;
const INTERIM_SETTLE = 350;

function recognitionBrowser() {
  return window as Window & {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
    SpeechRecognitionPhrase?: new (phrase: string, boost: number) => RecognitionPhrase;
  };
}

function recognitionConstructor() {
  const browser = recognitionBrowser();
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function isWakePhrase(transcript: string) {
  const phrase = transcript.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return /^(?:привет|эй|хей|слушай|окей) (?:драйви|драйв и|драйве|drivee)$/.test(phrase);
}

export function useWakePhrase(blocked: boolean, onWake: () => void) {
  const [mode, setMode] = useState<WakeMode>("off");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [lastHeard, setLastHeard] = useState("");
  const wake = useEffectEvent(() => {
    if (!blocked && !document.hidden) onWake();
  });

  async function enable() {
    const Engine = recognitionConstructor();
    setMessage("");
    if (!Engine || !navigator.mediaDevices?.getUserMedia) {
      setMessage("В этом браузере голосовой вызов недоступен. Открой помощника кнопкой.");
      return;
    }
    setBusy(true);
    try {
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphone.getTracks().forEach(track => track.stop());
      if (!Engine.available || !("processLocally" in Engine.prototype)) {
        setMode("offer-online");
        return;
      }
      const pack = await Engine.available(RUSSIAN).catch(() => "unavailable");
      setMode(pack === "available" ? "local" :
        Engine.install && (pack === "downloadable" || pack === "downloading") ? "install" : "offer-online");
    } catch {
      setMessage("Не удалось получить доступ к микрофону. Открой помощника кнопкой.");
    } finally {
      setBusy(false);
    }
  }

  async function install() {
    const Engine = recognitionConstructor();
    setBusy(true);
    try {
      const ready = await Engine?.install?.(RUSSIAN);
      setMode(ready && await Engine?.available?.(RUSSIAN) === "available" ? "local" : "offer-online");
    } catch {
      setMode("offer-online");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const Engine = recognitionConstructor();
    if (blocked || !Engine || (mode !== "local" && mode !== "online")) return;
    const createRecognition = () => new Engine();
    let recognition: Recognition | undefined;
    let timer: number | undefined;
    let matched = false;
    let finished = false;
    let usePhraseHints = true;
    const debug = new URLSearchParams(window.location.search).get("wakeDebug") === "1";
    const trace = (event: string, details?: unknown) => {
      if (debug) console.debug(`[WakePhrase][${new Date().toISOString()}][${mode}] ${event}`, details ?? "");
    };

    function stop() {
      window.clearTimeout(timer);
      setCapturing(false);
      if (!recognition) return;
      recognition.onresult = recognition.onerror = recognition.onend = null;
      recognition.onaudiostart = null;
      recognition.onspeechend = recognition.onnomatch = null;
      recognition.abort();
      recognition = undefined;
    }

    function start() {
      if (finished || recognition || document.hidden) return;
      const instance = createRecognition();
      let stopping = false;
      let interimMatchAt: number | undefined;
      function finishPhrase() {
        if (stopping) return;
        stopping = true;
        instance.stop();
      }
      recognition = instance;
      instance.lang = "ru-RU";
      instance.continuous = false;
      instance.interimResults = true;
      instance.maxAlternatives = 3;
      if (mode === "local") instance.processLocally = true;
      const Phrase = recognitionBrowser().SpeechRecognitionPhrase;
      if (usePhraseHints && mode === "local" && Phrase && "phrases" in instance) {
        instance.phrases = [new Phrase("Привет, Драйви", 8), new Phrase("Эй, Драйви", 8)];
      }
      instance.onaudiostart = () => setCapturing(true);
      if (debug) {
        for (const event of ["start", "audiostart", "speechstart", "speechend", "nomatch", "end"]) {
          instance.addEventListener(event, () => trace(event));
        }
      }
      instance.onspeechend = finishPhrase;
      instance.onnomatch = () => {
        interimMatchAt = undefined;
        setMessage("Браузер услышал звук, но не распознал фразу.");
      };
      instance.onresult = event => {
        if (debug) trace("result", {
          resultIndex: event.resultIndex,
          results: Array.from(event.results, result => ({
            isFinal: result.isFinal,
            alternatives: Array.from(result, ({ transcript, confidence }) => ({ transcript, confidence })),
          })),
        });
        if (matched || document.hidden) return;
        for (let index = event.resultIndex; index < event.results.length; index++) {
          const result = event.results[index];
          const alternatives = Array.from(result);
          if (!result.isFinal) {
            interimMatchAt = isWakePhrase(alternatives[0]?.transcript ?? "") ?
              interimMatchAt ?? performance.now() : undefined;
            continue;
          }
          interimMatchAt = undefined;
          setMessage("");
          setLastHeard(alternatives[0]?.transcript.trim() ?? "");
          if (alternatives.some(({ transcript }) => isWakePhrase(transcript))) {
            matched = true;
            timer = window.setTimeout(completeHandoff, HANDOFF_TIMEOUT);
            trace("abort: handoff");
            instance.abort();
            break;
          }
        }
      };
      instance.onerror = ({ error, message }) => {
        trace("error", { error, message });
        if (matched) return;
        if (error === "no-speech" || error === "aborted") return;
        if (error === "phrases-not-supported" && instance.phrases?.length) {
          usePhraseHints = false;
          stop();
          timer = window.setTimeout(start, RETRY_DELAY);
          return;
        }
        finished = true;
        stop();
        if (mode === "local" && (error === "language-not-supported" || error === "service-not-allowed")) {
          setMode("offer-online");
          return;
        }
        setMode("off");
        setMessage(error === "not-allowed" ? "Доступ к микрофону запрещён. Открой помощника кнопкой." :
          "Голосовой вызов остановлен. Открой помощника кнопкой или включи вызов снова.");
      };
      instance.onend = () => {
        recognition = undefined;
        setCapturing(false);
        if (document.hidden || finished) return;
        if (matched) {
          completeHandoff();
          return;
        }
        if (interimMatchAt !== undefined) {
          trace("handoff: interim result after end");
          timer = window.setTimeout(() => {
            matched = true;
            completeHandoff();
          }, Math.max(0, INTERIM_SETTLE - (performance.now() - interimMatchAt)));
          return;
        }
        timer = window.setTimeout(start, RETRY_DELAY);
      };
      try {
        instance.start();
      } catch {
        stop();
        setMode("off");
        setMessage("Не удалось запустить голосовой вызов. Открой помощника кнопкой.");
      }
    }

    function completeHandoff() {
      if (finished || !matched || document.hidden) return;
      finished = true;
      stop();
      trace("startMapVoice");
      wake();
    }

    function visibilityChanged() {
      if (document.hidden) {
        trace("paused: hidden");
        matched = false;
        stop();
      } else {
        timer = window.setTimeout(start, RELEASE_DELAY);
      }
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    timer = window.setTimeout(start, RELEASE_DELAY);
    return () => {
      finished = true;
      document.removeEventListener("visibilitychange", visibilityChanged);
      stop();
    };
  }, [blocked, mode]);

  return {
    mode, busy, message, capturing, lastHeard, enable, install,
    enableOnline: () => setMode("online"),
    offerOnline: () => setMode("offer-online"),
    disable: () => {
      setMode("off");
      setLastHeard("");
    },
  };
}
