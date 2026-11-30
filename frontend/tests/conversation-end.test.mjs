import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { endsConversation, farewellClip, waitForFarewell } from "../app/conversation-end.ts";

test("only explicit requests to end the conversation close the assistant", () => {
  for (const text of [
    "Замолчи.", "Зимолчи.", "Заверши диалог.", "Помолчи.", "Помолчим.", "Заверши разговор.", "Завершить голосовой разговор.",
    "Пожалуйста, выключи помощника.", "Драйви, можешь заверить диалог?", "Ладно, давай закончим разговор.",
    "Пожалуйста, помолчи уже.", "Можешь помолчать?", "Спасибо, на этом всё.", "Закрой эту карточку.",
  ]) {
    assert.equal(endsConversation(text), true, text);
  }
  for (const text of ["Заверши поездку.", "Не завершай разговор.", "Как завершить разговор?", "Выключи режим заработка.",
    "Скажи пассажиру замолчи.", "Помолчи и заверши поездку.", "Драйви, не закрывай карточку.",
    "Выключи микрофон.", "Стоп.", "Помолчи 30 секунд."]) {
    assert.equal(endsConversation(text), false, text);
  }
});

test("the farewell recording exists", async () => {
  const file = await readFile(new URL("../public" + farewellClip, import.meta.url));
  assert.ok(file.length > 512);
});

test("closing can continue when the audio player never completes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finished = false;
  const playback = waitForFarewell(() => new Promise(() => {})).then(() => { finished = true; });

  t.mock.timers.tick(2499);
  await Promise.resolve();
  assert.equal(finished, false);

  t.mock.timers.tick(1);
  await playback;
  assert.equal(finished, true);
});

test("successful farewell playback releases the close immediately", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await waitForFarewell(async () => {});
});
