// Composes the Docs page background out of pieces of the homepage painting, rearranged into a new view of the
// same world: busy at both sides, open paper in the middle where the text goes.
// Run with `node scripts/compose-docs-art.mjs`. The result is committed.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const painting = resolve(root, "public/images/clawfi-world.png");
const WIDTH = 1672;
const HEIGHT = 941;
/** The painting's bare paper. */
const PAPER = [251, 246, 243];

// The sun is placed on its own, and the cliff bear would only survive as a half-faded ghost, so both are painted out
// of the copy the other pieces are cut from.
const erased = await sharp(painting)
  .composite([
    {
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">` +
          `<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter>` +
          `<g fill="rgb(${PAPER})" filter="url(#s)"><circle cx="632" cy="254" r="154"/>` +
          `<ellipse cx="1048" cy="716" rx="62" ry="58"/></g></svg>`,
      ),
    },
  ])
  .png()
  .toBuffer()
  .then((withAlpha) => sharp(withAlpha).removeAlpha().png().toBuffer());

/**
 * A piece of the painting with its paper turned pure white, so it can be laid over others as a wash. `fade` is how
 * far each edge dissolves into white, in the piece's final pixels.
 */
async function piece({ from, width, source = erased, flop = false, fade = {}, strength = 1 }) {
  const [left, top, w, h] = from;
  let image = sharp(source).extract({ left, top, width: w, height: h }).resize({ width });
  if (flop) image = image.flop();
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { left: l = 0, right: r = 0, top: t = 0, bottom: b = 0 } = fade;
  const smooth = (x) => x * x * (3 - 2 * x);
  const ramp = (distance, length) => (length ? smooth(Math.min(1, distance / length)) : 1);
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const solid =
        strength * ramp(x, l) * ramp(info.width - 1 - x, r) * ramp(y, t) * ramp(info.height - 1 - y, b);
      const i = (y * info.width + x) * 3;
      for (let c = 0; c < 3; c++) {
        const wash = Math.min(255, (data[i + c] * 255) / PAPER[c]);
        data[i + c] = Math.round(255 - (255 - wash) * solid);
      }
    }
  }
  return { input: await sharp(data, { raw: info }).png().toBuffer(), width: info.width, height: info.height };
}

/** Lays a piece down at a corner position. */
const at = ({ input }, left, top) => ({ input, left, top, blend: "multiply" });

// Right side: the waterfalls, arches and a domed machine, facing the other way.
const falls = await piece({ from: [0, 0, 660, 941], width: 660, flop: true, fade: { left: 260 } });
// Left side: the far bridges, two small machines and the bear on the cliff, brought closer.
const bridges = await piece({ from: [500, 250, 585, 691], width: 690, fade: { right: 230, top: 150, left: 0 } });
// A lower, smaller sun on the other side of the sky.
const sun = await piece({
  source: painting,
  from: [466, 76, 336, 340],
  width: 262,
  fade: { left: 14, right: 14, top: 14, bottom: 14 },
});
// Tall faraway arches in the upper left, and a few sprigs and clouds to tie the sides together.
const arches = await piece({ from: [30, 0, 320, 330], width: 330, fade: { right: 90, bottom: 110 }, strength: 0.8 });
const cloud = await piece({ from: [780, 60, 290, 190], width: 420, fade: { left: 60, right: 60, top: 40, bottom: 40 } });
const sprig = await piece({ from: [1540, 325, 90, 190], width: 100, fade: { bottom: 40, left: 12, right: 12 } });

await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: { r: PAPER[0], g: PAPER[1], b: PAPER[2] } } })
  .composite([
    at(arches, 0, 0),
    at(sun, 1010, 22),
    at(cloud, 270, 60),
    at(bridges, 0, HEIGHT - bridges.height),
    at(falls, WIDTH - falls.width, 0),
    at(sprig, 18, 250),
  ])
  .webp({ quality: 86 })
  .toFile(resolve(root, "public/images/docs-world.webp"));

console.log("Wrote public/images/docs-world.webp");
