// The 15 easing curves the schema allows (Penner formulas, as on easings.net).
// Each maps progress 0..1 to eased progress; f(0) = 0 and f(1) = 1. Back/elastic overshoot.
const C1 = 1.70158;
const C2 = C1 * 1.525;
const C3 = C1 + 1;
const C4 = (2 * Math.PI) / 3;

function outBounce(x) {
  const n = 7.5625, d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}

export const EASE = {
  linear: (x) => x,
  inQuad: (x) => x * x,
  outQuad: (x) => 1 - (1 - x) * (1 - x),
  inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  inCubic: (x) => x ** 3,
  outCubic: (x) => 1 - (1 - x) ** 3,
  inOutCubic: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
  inSine: (x) => 1 - Math.cos((x * Math.PI) / 2),
  outSine: (x) => Math.sin((x * Math.PI) / 2),
  inOutSine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  inBack: (x) => C3 * x ** 3 - C1 * x * x,
  outBack: (x) => 1 + C3 * (x - 1) ** 3 + C1 * (x - 1) ** 2,
  inOutBack: (x) => (x < 0.5
    ? ((2 * x) ** 2 * ((C2 + 1) * 2 * x - C2)) / 2
    : ((2 * x - 2) ** 2 * ((C2 + 1) * (x * 2 - 2) + C2) + 2) / 2),
  outElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * C4) + 1),
  outBounce,
};

// Endpoints are exact (some formulas give 2e-16 at 0): a start state is exactly hidden.
export const ease = (name, x) => (x <= 0 ? 0 : x >= 1 ? 1 : (EASE[name] || EASE.linear)(x));
