"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Mic, MicOff, SendHorizontal, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { arrivalCommand, type Ride } from "./demo-order";
import { AssistantAvatar, type AvatarState } from "./assistant-avatar";

type Turn = { question: string; sentAt: number; answer: string; reply?: string; repliedAt?: number };

const clock = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const betweenOrders = ["Где выше спрос?", "Сколько я заработал?"];
const pickupQuestion = "Куда подавать машину?";

function ChatMessage({ driver = false, text, time }: { driver?: boolean; text: string; time?: number }) {
  return <p className={driver ? "phone-message from-driver" : "phone-message"}>
    <span className="sr-only">{driver ? "Вы" : "Помощник"}: </span>{text}
    {time !== undefined && <time dateTime={new Date(time).toISOString()}>{clock.format(time)}</time>}
  </p>;
}

function demoReply(question: string, { stage, order }: Ride) {
  if (stage === "trip" && /куда|назначени/i.test(question)) return `Место назначения — ${order.destination}.`;
  if (stage === "waiting" && /подава|подач|куда ехать/i.test(question)) return `Вы у места подачи. ${order.meeting}.`;
  if (stage === "pickup" && /подава|подач|куда ехать/i.test(question)) return `${order.meeting}. До подачи примерно ${order.minutes} мин.`;
  if (/заработ|доход|сколько/i.test(question)) return "В демо за смену вышло 2 400 ₽ за 4 часа.";
  if (/спрос|район|заказ/i.test(question)) return "В примере спрос выше в центре. Посмотреть заказы рядом?";
  if (/пассажир|сообщени/i.test(question)) {
    if (stage === "trip") return "Откройте чат с пассажиром в карточке поездки.";
    return stage === "pickup" || stage === "waiting" ? "Скажите «Я на месте», чтобы подготовить сообщение." : "Связь с пассажиром появится после принятия заказа.";
  }
  return "Я получил вашу фразу. Спросите о заработке или спросе в районе.";
}

export function useDemoConversation(ride: Ride) {
  const { stage, notified, arrival } = ride;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [previewTurn, setPreviewTurn] = useState<number | null>(null);
  const nextId = useRef(0);
  const pendingIndex = turns.findIndex(turn => turn.reply === undefined);

  useEffect(() => {
    if (pendingIndex < 0) return;
    const timer = window.setTimeout(() => {
      const repliedAt = Date.now();
      setTurns(history => history.map((turn, index) => index === pendingIndex
        ? { ...turn, reply: turn.answer, repliedAt } : turn));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [pendingIndex]);

  function send(text: string, serverAnswer?: string) {
    const question = text.trim();
    const sentAt = Date.now();
    if (!question) return;
    const id = nextId.current++;
    let answer = serverAnswer ?? demoReply(question, ride);
    if ((stage === "pickup" || stage === "waiting") && /я на месте|я приехал|я подъехал/i.test(question)) {
      answer = notified ? "В демо пассажир уже получил сообщение." : "Проверьте текст сообщения пассажиру.";
      if (!notified) setPreviewTurn(id);
    }
    setTurns(history => [...history, { question, answer, sentAt }]);
  }

  function finishPreview(confirmed: boolean) {
    if (previewTurn === null) return;
    if (confirmed) ride.messagePassenger(arrival);
    const answer = confirmed ? `Сообщение отправлено в демо: «${arrival}»` : "Отправка сообщения отменена.";
    setTurns(history => history.map((turn, index) => index === previewTurn
      ? { ...turn, answer, reply: turn.reply === undefined ? undefined : answer } : turn));
    setPreviewTurn(null);
  }

  return { turns, send, stage, preview: previewTurn !== null, notified, arrival, passenger: ride.order.passenger,
    confirmMessage: () => finishPreview(true), cancelMessage: () => finishPreview(false) };
}

export type VoiceView = "voice" | "transcript" | "chat";

export function useReplySpeech(turns: Turn[], active: boolean) {
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState(false);
  const completed = turns.filter(turn => turn.reply !== undefined).length;
  const spoken = useRef(completed);

  useEffect(() => {
    if (!active || !window.speechSynthesis) return;
    setSpeechError(false);
    return () => { window.speechSynthesis.cancel(); setSpeaking(false); };
  }, [active]);

  useEffect(() => {
    const previous = spoken.current;
    spoken.current = completed;
    if (!active || previous >= completed) return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setSpeechError(true);
      return;
    }
    for (const turn of turns.slice(previous, completed)) {
      const utterance = new SpeechSynthesisUtterance(turn.reply);
      utterance.lang = "ru-RU";
      setSpeaking(true);
      utterance.onend = () => setSpeaking(window.speechSynthesis.pending);
      utterance.onerror = event => {
        setSpeaking(false);
        if (event.error !== "interrupted" && event.error !== "canceled") setSpeechError(true);
      };
      window.speechSynthesis.speak(utterance);
    }
  }, [active, turns, completed]);
  return { speaking, speechError };
}

type Conversation = ReturnType<typeof useDemoConversation>;
type DriverChatProps = Pick<Conversation, "turns" | "send" | "stage" | "notified"> & {
  backToOrders: () => void;
  avatarState: AvatarState;
  view: VoiceView;
  changeView: (next: VoiceView) => void;
  muted: boolean;
  toggleMic: () => void;
  connected: boolean;
  manual: boolean;
  finishPhrase: () => void;
  transcribing: boolean;
  recordingError: string;
  speaking: boolean;
  voiceStatus: string;
  speechError: boolean;
};

export function DriverChat({ turns, send, stage, notified, backToOrders, avatarState,
  view, changeView, muted, toggleMic, connected, manual,
  finishPhrase, transcribing, recordingError, speaking, voiceStatus, speechError }: DriverChatProps) {
  const showChat = view !== "voice";
  const active = view !== "chat";
  const suggestions = stage === "trip" ? ["Куда ехать?", "Как написать пассажиру?"] :
    stage === "pickup" || stage === "waiting" ? (notified ? [pickupQuestion] : [pickupQuestion, arrivalCommand]) : betweenOrders;
  const [draft, setDraft] = useState("");
  const history = useRef<HTMLDivElement>(null);
  const orbSlot = useRef<HTMLSpanElement>(null);
  const previousOrb = useRef<DOMRect | undefined>(undefined);
  const modeButton = useRef<HTMLButtonElement>(null);

  function navigate(next: VoiceView) {
    previousOrb.current = orbSlot.current?.getBoundingClientRect();
    changeView(next);
  }

  function switchMode() {
    navigate(showChat ? "voice" : "transcript");
  }

  useLayoutEffect(() => {
    const from = previousOrb.current;
    previousOrb.current = undefined;
    const slot = orbSlot.current;
    if (!from || !slot) return;
    modeButton.current?.focus({ preventScroll: true });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = slot.getBoundingClientRect();
    if (!to.width || !from.width) return;
    const dx = from.x + from.width / 2 - to.x - to.width / 2;
    const dy = from.y + from.height / 2 - to.y - to.height / 2;
    const motion = slot.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` },
      { transform: "none" },
    ], { duration: 480, easing: "cubic-bezier(.32,0,.16,1)" });
    return () => motion.cancel();
  }, [view]);

  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns, showChat]);

  const last = turns.at(-1);
  const processing = transcribing || Boolean(last && !last.reply);
  const caption = recordingError || (transcribing ? "" : last?.reply ?? last?.question ??
    (muted ? "Можно написать сообщение." : connected ? "Можно говорить или писать." : "Разрешите доступ к микрофону."));
  const micLabel = muted ? "Включить микрофон" : "Выключить микрофон";
  const micButton = <button type="button" className="mic-toggle" aria-label={micLabel} title={micLabel}
    aria-pressed={!muted} onClick={toggleMic}>
    {muted ? <MicOff size={18} /> : <Mic size={18} />}
  </button>;
  const exitButton = <button type="button" className="voice-exit" aria-label="Завершить голосовой режим"
    title="Завершить голосовой режим" onClick={() => navigate("chat")}>
    <X size={20} />
  </button>;

  return (
    <section className="driver-phone" aria-labelledby="chat-title">
      <header className="phone-header">
        {showChat && <button className="ride-back" type="button" aria-label="К карте заказов" onClick={backToOrders}><ArrowLeft size={18} /></button>}
        {showChat && <button ref={modeButton} type="button" className="orb-return"
          aria-label={active ? "Вернуться к разговору" : "Начать голосовой разговор"}
          title={active ? "Вернуться к разговору" : "Начать голосовой разговор"} onClick={switchMode}>
          <span ref={orbSlot} className="orb-slot"><AssistantAvatar state={avatarState} /></span>
        </button>}
        <div>
          <h2 id="chat-title">{showChat ? "Drive Assistant" : "Голосовой режим"}</h2>
          <p>Помощник водителя{view === "transcript" && <> · <span role="status">{voiceStatus}</span></>}</p>
        </div>
      </header>
      {showChat ? <>
      <div ref={history} className="phone-history" role="log" aria-label="История диалога" tabIndex={0}>
        {turns.length === 0 && <p className="passenger-empty">Спросите о смене или включите голосовой режим.</p>}
        {turns.map((turn, index) => <div className="phone-turn" key={index}>
          {(index === 0 || date.format(turn.sentAt) !== date.format(turns[index - 1].sentAt)) &&
            <p className="phone-date">{date.format(turn.sentAt)}</p>}
          <ChatMessage driver text={turn.question} time={turn.sentAt} />
          <ChatMessage text={turn.reply ?? "Готовлю ответ…"} time={turn.repliedAt} />
        </div>)}
        {recordingError && <p className="phone-notice" role="alert">{recordingError}</p>}
      </div>
      <div className="phone-suggestions" role="group" aria-label="Быстрые вопросы">
        {suggestions.map(question => <button type="button" key={question} onClick={() => send(question)}>{question}</button>)}
      </div>
      </> : <>
        <div className="phone-voice" data-processing={processing} data-speaking={speaking}>
          <button ref={modeButton} type="button" className="orb-open" aria-label="Перейти в переписку" title="Перейти в переписку" onClick={switchMode}>
            <span ref={orbSlot} className="orb-slot"><AssistantAvatar state={avatarState} large /></span>
          </button>
          <div className="phone-caption" role="status" aria-atomic="true">
            <h3>{voiceStatus}</h3><p>{caption}</p>
          </div>
        </div>
      </>}
      {manual && <button type="button" onClick={finishPhrase}>Отправить запись</button>}
      <form className="phone-compose" onSubmit={event => {
        event.preventDefault();
        if (!draft.trim()) return;
        send(draft);
        setDraft("");
      }}>
        <input aria-label="Сообщение водителя" placeholder="Введите сообщение" value={draft}
          onChange={event => setDraft(event.target.value)} />
        {draft.trim() && <button type="submit" aria-label="Отправить"><SendHorizontal size={18} /></button>}
        {active && micButton}
        {active && exitButton}
      </form>
      {speechError && <p className="phone-notice" role="status">Озвучка недоступна. Ответ есть в переписке.</p>}
    </section>
  );
}

export function PassengerMessagePreview({ preview, arrival, passenger, confirmMessage, cancelMessage }: Conversation) {
  return <Dialog open={preview} onOpenChange={open => { if (!open) cancelMessage(); }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Сообщение пассажиру</DialogTitle>
            <DialogDescription>Демозаказ · Получатель: {passenger}</DialogDescription>
          </DialogHeader>
          <p>{arrival}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancelMessage}>Отмена</Button>
            <Button type="button" onClick={confirmMessage}>Отправить</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>;
}
