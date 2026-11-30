export const farewell = "Буду молчать.";
export const farewellClip = "/voice/11ad355397f76dc2de0949f5.mp3";
const farewellTimeoutMs = 2500;

export async function waitForFarewell(play: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      new Promise<void>(resolve => { timer = setTimeout(resolve, farewellTimeoutMs); }),
      play(),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const endCommands = [
  /^(?:заверши(?:ть|м)?|завери(?:ть)?|закончи(?:ть|м)?|закрой|прекрати(?:ть)?|останови) (?:наш |этот )?(?:голосовой )?(?:разговор|диалог|общение)$/u,
  /^(?:заверши|закрой|выключи|отключи) (?:голосовой режим|(?:голосового )?помощника|(?:эту )?карточку|себя)$/u,
  /^(?:(?:з[аи]|п[оа])?молч(?:и(?:м)?|ать)|выключись|отключись|хватит|хватит говорить|перестань говорить|больше не говори|больше не слушай|на этом все|разговор окончен)$/u,
];

export function endsConversation(transcript: string) {
  const words = transcript.toLowerCase().replace(/ё/gu, "е").replace(/[^а-яa-z0-9]+/gu, " ").trim();
  const command = words
    .replace(/^(?:(?:драйви|помощник|пожалуйста|спасибо|ладно|хорошо|давай|можешь|можно|прошу|попрошу) +)+/u, "")
    .replace(/(?: +(?:пожалуйста|спасибо|драйви|пока|уже))+$/u, "");
  return endCommands.some(pattern => pattern.test(command));
}
