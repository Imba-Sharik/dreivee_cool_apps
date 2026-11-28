import { createAvatar } from "@bible-strong/avatar-react";

export default createAvatar({
  name: "Drive Assistant",
  body: {
    primary: { type: "sphere", width: 220, height: 220, depth: 220, roundness: 1 },
    nodes: [],
  },
  colors: { body: "#96ea28", eyes: "#373c46" },
  face: { eyes: { width: 1, height: 1.12, gap: 1, shiftY: 0 }, perspective: 1 },
});
