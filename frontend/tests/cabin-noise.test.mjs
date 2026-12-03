import assert from "node:assert/strict";
import test from "node:test";
import { addressedCommand, createCabinSpeechGate } from "../app/cabin-noise.ts";

test("only a leading address opens a microphone command, including confirmations", () => {
  for (const phrase of ["Ставь 700", "Да", "Они сказали Драйви, бери", "Драйвинг", "Привет, Драйви!"]) {
    assert.equal(addressedCommand(phrase), undefined);
  }
  assert.equal(addressedCommand(" ДРАЙВИ, ставь 500, нет, 550! "), "ставь 500, нет, 550!");
  assert.equal(addressedCommand("Привет, Драйви — да."), "да.");
});

test("a steady cabin background stays below onset and remains quiet after a short louder phrase", () => {
  const gate = createCabinSpeechGate();
  for (let i = 0; i < 100; i++) assert.equal(gate(-32 + (i % 4), false), false);
  for (let i = 0; i < 25; i++) assert.equal(gate(-18 + (i % 3), i > 3), true);
  for (let i = 0; i < 60; i++) assert.equal(gate(-32 + (i % 4), true), false);
});
