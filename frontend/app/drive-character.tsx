import { Avatar } from "@bible-strong/avatar-react";
import type { ComponentProps } from "react";

type Character = ComponentProps<typeof Avatar>["character"];
const character: Character = {
  name: "Drive Assistant",
  body: {
    primary: { type: "sphere", width: 220, height: 220, depth: 220, roundness: 1 },
    nodes: [],
  },
  colors: { body: "#96ea28", eyes: "#373c46" },
  face: { eyes: { width: 1, height: 1.12, gap: 1, shiftY: 0 }, perspective: 1 },
};

type BodyPart = Character["body"]["nodes"][number];
const earShell = character.colors.body;

function earPart(color: NonNullable<BodyPart["color"]>, position: BodyPart["position"], width: number, height: number, depth: number): BodyPart {
  return {
    color, position, rotation: [0, -18, -14],
    surface: { type: "sphere", width, height, depth, roundness: 1 },
  };
}

const listening: Character = {
  ...character,
  body: {
    ...character.body,
    nodes: [
      earPart(earShell, [-105, -3, 48], 52, 61, 24),
      // Offset the inner surface toward the face to open the C on that side.
      earPart("#426f30", [-109, -3, 61], 39, 46, 9),
      earPart(earShell, [-100, -3, 68], 36, 33, 7),
    ],
  },
};

const speaking: Character = {
  ...character,
  face: {
    ...character.face,
    mouth: { enabled: true, shape: "curve", curve: 34, width: 29, height: 10, x: 0, y: 49, angle: 0 },
  },
};

export default function DriveCharacter(props: Omit<ComponentProps<typeof Avatar>, "character">) {
  const model = props.state === "listening" ? listening : props.state === "streaming" ? speaking : character;
  return <Avatar {...props} character={model} />;
}
