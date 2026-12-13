// Cuts stand-in game art out of the homepage painting, so the machines look painted before the final images
// exist. Run with `node scripts/cut-placeholder-art.mjs`. The results are committed. The final art goes in
// public/images/game/ and takes over in lib/art.ts.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const painting = resolve(root, "public/images/clawfi-world.png");
const out = resolve(root, "public/images/placeholder");
mkdirSync(out, { recursive: true });

const points = (list) => list.map(([x, y]) => `${x},${y}`).join(" ");

/** A region of the painting, enlarged. Outlines below are written in the enlarged picture's pixels. */
function region([x, y, width, height], scale) {
  return sharp(painting)
    .extract({ left: x, top: y, width, height })
    .resize(width * scale, height * scale, { kernel: "lanczos3" })
    .ensureAlpha()
    .png()
    .toBuffer();
}

/** Keeps only what is inside the outline, with a slightly soft edge like wet paint. */
async function cut(source, outline, soften = 1.6) {
  const { width, height } = await sharp(source).metadata();
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<filter id="s"><feGaussianBlur stdDeviation="${soften}"/></filter>` +
      `<polygon points="${points(outline)}" fill="#fff" filter="url(#s)"/></svg>`,
  );
  return sharp(source)
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

/** Crops to a box and saves. The box is kept explicit so the parts of the claw still line up. */
async function save(name, buffer, box) {
  let image = sharp(buffer);
  if (box) image = sharp(await image.extract(box).png().toBuffer());
  await image.webp({ quality: 92, alphaQuality: 95 }).toFile(resolve(out, `${name}.webp`));
}

// ── The bear ──
const BEAR = [
  [262, 150], [264, 112], [282, 78], [312, 53], [350, 45], [388, 53], [416, 76], [430, 98], [472, 84], [522, 77],
  [582, 80], [640, 98], [678, 126], [702, 106], [732, 96], [772, 100], [806, 124], [826, 164], [830, 215],
  [812, 256], [776, 283], [746, 290], [748, 332], [736, 374], [712, 412], [678, 442], [656, 456], [694, 474],
  [732, 512], [766, 566], [790, 622], [794, 650], [754, 660], [704, 672], [718, 712], [724, 750], [722, 795],
  [708, 842], [680, 874], [640, 893], [598, 896], [562, 882], [534, 858], [480, 862], [420, 866], [355, 860],
  [302, 848], [262, 862], [216, 884], [170, 887], [124, 862], [94, 818], [77, 762], [81, 710], [104, 674],
  [140, 660], [162, 660], [158, 628], [176, 586], [214, 538], [268, 488], [318, 460], [354, 442], [326, 408],
  [302, 366], [288, 318], [284, 288], [292, 236], [306, 214], [276, 192],
];
const BOW = [
  [318, 428], [348, 420], [430, 452], [452, 446], [472, 453], [556, 430], [590, 444], [584, 542], [564, 550],
  [504, 524], [548, 634], [522, 628], [492, 648], [452, 522], [440, 524], [368, 638], [346, 618], [314, 626],
  [354, 526], [322, 524],
];
const bearBox = { left: 74, top: 42, width: 760, height: 860 };
const bearRegion = await region([1205, 395, 170, 160], 6);
const bear = await cut(bearRegion, BEAR);
const bow = await cut(bearRegion, BOW, 1);

await save("bear-legendary", bear, bearBox);
// Rare: apricot, with a dusty blue bow.
const apricot = await sharp(bear).modulate({ hue: 16, brightness: 1.04, saturation: 1.05 }).png().toBuffer();
const blueBow = await sharp(bow).modulate({ hue: 215, saturation: 0.7 }).png().toBuffer();
await save("bear-rare", await sharp(apricot).composite([{ input: blueBow }]).png().toBuffer(), bearBox);
// Common: cream and oat.
await save(
  "bear-common",
  await sharp(bear).modulate({ hue: 28, saturation: 0.42, brightness: 1.07 }).png().toBuffer(),
  bearBox,
);

// ── The claw, in separate parts so the prongs can open and close ──
const clawRegion = await region([1225, 185, 140, 215], 5);
const PARTS = {
  "claw-hub": [
    [248, 640], [262, 627], [296, 622], [292, 575], [298, 565], [350, 565], [356, 575], [354, 622], [386, 628],
    [398, 640], [398, 700], [416, 703], [416, 740], [392, 743], [362, 742], [356, 764], [292, 764], [284, 743],
    [250, 741], [230, 737], [230, 703], [248, 700],
  ],
  "claw-left": [
    [250, 704], [214, 701], [168, 729], [128, 774], [96, 824], [78, 860], [80, 902], [94, 948], [124, 998],
    [150, 1023], [174, 1035], [179, 1024], [162, 994], [133, 944], [117, 900], [115, 866], [133, 827],
    [167, 787], [202, 757], [224, 746], [250, 739],
  ],
  "claw-right": [
    [410, 704], [442, 699], [478, 724], [522, 773], [558, 824], [573, 860], [571, 902], [557, 948], [527, 998],
    [501, 1025], [479, 1035], [475, 1023], [492, 990], [517, 944], [532, 900], [532, 867], [517, 832],
    [482, 787], [448, 757], [424, 744], [410, 739],
  ],
  "claw-middle": [
    [304, 758], [342, 758], [350, 790], [355, 842], [353, 902], [340, 962], [324, 990], [318, 976], [320, 902],
    [310, 842], [303, 800],
  ],
};
// Every part is saved on the same canvas, so stacking them at one position rebuilds the claw.
const clawBox = { left: 70, top: 560, width: 512, height: 480 };
for (const [name, outline] of Object.entries(PARTS)) await save(name, await cut(clawRegion, outline, 1), clawBox);

const trolley = await cut(
  clawRegion,
  [[236, 106], [260, 94], [388, 93], [402, 106], [402, 214], [386, 229], [350, 231], [344, 243], [298, 243],
    [290, 231], [250, 229], [236, 216]],
  1,
);
await save("claw-trolley", trolley, { left: 232, top: 88, width: 176, height: 158 });

// ── The painted cabinet, cut from its background ──
const MACHINE = [
  [34, 374], [50, 364], [68, 296], [104, 218], [157, 150], [226, 92], [304, 53], [392, 32], [480, 27], [578, 37],
  [677, 71], [757, 125], [824, 203], [873, 282], [900, 354], [944, 368], [946, 390], [934, 492], [920, 502],
  [920, 1040], [954, 1066], [954, 1102], [918, 1114], [920, 1385], [850, 1424], [772, 1476], [690, 1535],
  [620, 1550], [58, 1550], [52, 1522], [68, 1502], [68, 1118], [28, 1104], [28, 1072], [46, 1062], [46, 500],
  [32, 482], [30, 420],
];
const machineRegion = await region([1070, 15, 490, 790], 2);
const machine = await cut(machineRegion, MACHINE, 2.4);
const cabinet = await sharp(machine).extract({ left: 16, top: 8, width: 948, height: 1552 }).png().toBuffer();
// The Sponsored cabinet is the same building mirrored, in a lavender and gold light.
const sponsored = (image) => sharp(image).flop().modulate({ hue: 38, saturation: 0.92 }).png().toBuffer();

// ── The two cabinets in layers, so the bear and the claw can move on the machines page ──
// The outlines above, moved into the cabinet picture's pixels.
const onBear = (outline) => outline.map(([x, y]) => [254 + x / 3, 752 + y / 3]);
const onClaw = (outline) => outline.map(([x, y]) => [294 + x * 0.4, 332 + y * 0.4]);
const neck = BEAR.findIndex(([x, y]) => x === 656 && y === 456);
const chin = BEAR.findIndex(([x, y]) => x === 354 && y === 442);
const shoulders = BEAR.findIndex(([x, y]) => x === 318 && y === 460);
const HEAD = onBear([...BEAR.slice(0, neck + 1), [600, 470], [480, 482], [390, 468], ...BEAR.slice(chin)]);
const BODY = onBear([...BEAR.slice(neck, shoulders + 1), [354, 425], [480, 402], [620, 415]]);
const CLAW = Object.fromEntries(Object.entries(PARTS).map(([name, outline]) => [name, onClaw(outline)]));

// Each layer's box in the cabinet picture. components/machine/showpiece.ts holds the same numbers.
const LAYERS = [
  ["body", [BODY], { left: 276, top: 880, width: 260, height: 172 }],
  ["head", [HEAD], { left: 338, top: 762, width: 196, height: 154 }],
  ["bow", [onBear(BOW)], { left: 356, top: 888, width: 100, height: 82 }],
  ["hub", [CLAW["claw-hub"], CLAW["claw-middle"]], { left: 382, top: 554, width: 82, height: 178 }],
  ["prong-left", [CLAW["claw-left"]], { left: 320, top: 606, width: 78, height: 146 }],
  ["prong-right", [CLAW["claw-right"]], { left: 452, top: 606, width: 76, height: 146 }],
  ["rod", [[[412, 520], [432, 520], [432, 562], [412, 562]]], { left: 412, top: 520, width: 20, height: 42 }],
];

/** Fills the marked pixels from their surroundings, coarse to fine. */
function fill(rgba, hole, width, height) {
  const levels = [{ width, height, data: Float32Array.from(rgba), known: Float32Array.from(hole, (h) => (h ? 0 : 1)) }];
  while (levels.at(-1).width > 1 || levels.at(-1).height > 1) {
    const from = levels.at(-1);
    const w = Math.ceil(from.width / 2);
    const h = Math.ceil(from.height / 2);
    const to = { width: w, height: h, data: new Float32Array(w * h * 4), known: new Float32Array(w * h) };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sum = [0, 0, 0, 0];
        let weight = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const i = Math.min(from.height - 1, y * 2 + dy) * from.width + Math.min(from.width - 1, x * 2 + dx);
          const k = from.known[i];
          weight += k;
          for (let c = 0; c < 4; c++) sum[c] += from.data[i * 4 + c] * k;
        }
        if (!weight) continue;
        for (let c = 0; c < 4; c++) to.data[(y * w + x) * 4 + c] = sum[c] / weight;
        to.known[y * w + x] = Math.min(1, weight);
      }
    }
    levels.push(to);
  }
  for (let level = levels.length - 2; level >= 0; level--) {
    const fine = levels[level];
    const coarse = levels[level + 1];
    for (let y = 0; y < fine.height; y++) {
      for (let x = 0; x < fine.width; x++) {
        const i = y * fine.width + x;
        if (fine.known[i] >= 1) continue;
        const cx = Math.max(0, Math.min(coarse.width - 1, x / 2 - 0.25));
        const cy = Math.max(0, Math.min(coarse.height - 1, y / 2 - 0.25));
        const [x0, y0] = [Math.floor(cx), Math.floor(cy)];
        const [x1, y1] = [Math.min(coarse.width - 1, x0 + 1), Math.min(coarse.height - 1, y0 + 1)];
        const [fx, fy] = [cx - x0, cy - y0];
        for (let c = 0; c < 4; c++) {
          const at = (px, py) => coarse.data[(py * coarse.width + px) * 4 + c];
          fine.data[i * 4 + c] =
            (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
        }
      }
    }
  }
  return Buffer.from(Uint8ClampedArray.from(levels[0].data).buffer);
}

/** The cabinet with the bear and claw painted out, and rocks and lamps laid where the bear sat. */
async function emptied() {
  const size = { width: 948, height: 1552 };
  const outlines = [BODY, HEAD, onBear(BOW), CLAW["claw-hub"], CLAW["claw-middle"], CLAW["claw-left"], CLAW["claw-right"]];
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}">` +
      `<rect width="100%" height="100%" fill="#000"/>` +
      outlines.map((o) => `<polygon points="${points(o)}" fill="#fff" stroke="#fff" stroke-width="10"/>`).join("") +
      `</svg>`,
  );
  const hole = await sharp(mask).extractChannel(0).raw().toBuffer();
  const rgba = await sharp(cabinet).ensureAlpha().raw().toBuffer();
  const filled = await sharp(fill(rgba, hole.map((v) => (v > 40 ? 1 : 0)), size.width, size.height), {
    raw: { ...size, channels: 4 },
  })
    .png()
    .toBuffer();

  // A heap borrowed from the right of the chamber, mirrored, with soft edges so no seam shows.
  const heap = { left: 640, top: 935, width: 215, height: 122 };
  const soft = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${heap.width}" height="${heap.height}">` +
      `<filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="11"/></filter>` +
      `<ellipse cx="107" cy="92" rx="92" ry="48" fill="#fff" filter="url(#s)"/></svg>`,
  );
  const rocks = await sharp(cabinet).extract(heap).flop().composite([{ input: soft, blend: "dest-in" }]).png().toBuffer();
  return sharp(filled)
    .composite([{ input: rocks, left: 300, top: 935 }])
    .png()
    .toBuffer();
}

const layered = resolve(out, "showpiece");
mkdirSync(layered, { recursive: true });
const layer = (name, image, box) => save(`showpiece/${name}`, image, box);

const base = await emptied();
await layer("wager-base", base);
await layer("sponsored-base", await sponsored(base));
for (const [name, outlines, box] of LAYERS) {
  const parts = await Promise.all(outlines.map((outline) => cut(cabinet, outline, 1)));
  const whole = await sharp(parts[0])
    .composite(parts.slice(1).map((input) => ({ input })))
    .png()
    .toBuffer();
  await layer(`wager-${name}`, whole, box);
  await layer(`sponsored-${name}`, await sponsored(whole), { ...box, left: 948 - box.left - box.width });
}

// ── Parts of the cabinet for the wide machine a match is played in ──
await save("dome", await cut(machineRegion, [
  [36, 368], [68, 296], [104, 218], [157, 150], [226, 92], [304, 53], [392, 32], [480, 27], [578, 37], [677, 71],
  [757, 125], [824, 203], [873, 282], [900, 354], [944, 370], [944, 394], [920, 396], [890, 330], [840, 288],
  [780, 272], [714, 296], [668, 350], [644, 430], [636, 470], [566, 470], [550, 390], [500, 316], [420, 262],
  [320, 244], [226, 266], [148, 326], [104, 410], [92, 486], [34, 486], [30, 420],
], 1.4), { left: 16, top: 8, width: 940, height: 492 });
await save("column", await cut(machineRegion, [
  [36, 482], [100, 482], [84, 512], [82, 540], [80, 1040], [96, 1070], [96, 1080], [40, 1080], [42, 1064],
  [52, 1040], [52, 540], [50, 512],
], 0.8), { left: 34, top: 478, width: 68, height: 606 });
// The controls are drawn separately so they can move, so paint clean panel over them on the base.
const patch = async (from, to) => ({
  input: await sharp(machineRegion).extract(from).png().toBuffer(),
  left: to.left,
  top: to.top,
});
const bare = await sharp(machineRegion)
  .composite([
    await patch({ left: 270, top: 1064, width: 70, height: 70 }, { left: 197, top: 1064 }),
    await patch({ left: 268, top: 1088, width: 84, height: 48 }, { left: 355, top: 1088 }),
  ])
  .png()
  .toBuffer();
await save("base", await cut(bare, [
  [28, 1072], [954, 1068], [954, 1102], [918, 1114], [920, 1385], [850, 1424], [772, 1476], [690, 1535],
  [620, 1550], [58, 1550], [52, 1522], [68, 1502], [68, 1118], [28, 1104],
], 1.4), { left: 24, top: 1064, width: 934, height: 490 });

// ── The controls and dressing of the wide machine ──
await save("joystick", await cut(machineRegion, [
  [201, 1040], [204, 1024], [216, 1012], [232, 1008], [248, 1012], [260, 1024], [263, 1040], [258, 1056],
  [244, 1068], [240, 1072], [240, 1104], [258, 1110], [264, 1118], [254, 1127], [232, 1131], [210, 1127],
  [200, 1118], [206, 1110], [224, 1104], [224, 1072], [220, 1068], [206, 1056],
], 0.7), { left: 196, top: 1004, width: 72, height: 130 });
await save("button", await cut(machineRegion, [
  [360, 1108], [366, 1099], [382, 1094], [397, 1093], [414, 1095], [428, 1100], [434, 1110], [432, 1120],
  [416, 1129], [397, 1132], [376, 1129], [362, 1120],
], 0.7), { left: 356, top: 1088, width: 82, height: 48 });
await save("crystal", await cut(machineRegion, [
  [728, 705], [764, 786], [756, 830], [724, 960], [690, 1000], [648, 1010], [640, 940], [648, 830], [680, 770],
], 1), { left: 636, top: 700, width: 132, height: 314 });

// The far side of the chamber: the painting's own arches, to be laid in faintly.
await sharp(painting)
  .extract({ left: 0, top: 40, width: 1000, height: 700 })
  .resize({ width: 900 })
  .webp({ quality: 78 })
  .toFile(resolve(out, "backdrop.webp"));

// ── The world around the machines: a petal from a berry sprig and a cloud, to drift across the machines page ──
const berry = await region([1422, 17, 22, 24], 4);
await save("showpiece/petal", await cut(berry, [
  [30, 8], [50, 8], [66, 20], [78, 42], [78, 66], [66, 82], [46, 84], [26, 72], [12, 50], [10, 28], [18, 14],
], 1));
{
  const size = { left: 780, top: 55, width: 285, height: 200 };
  const { data, info } = await sharp(painting).extract(size).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const PAPER = [251, 246, 243];
  const EDGE = 40;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      // The further from bare paper, the more solid. The box's own edges fade out.
      const paint = Math.hypot(...PAPER.map((value, c) => value - data[i + c]));
      const inside = Math.min(1, x / EDGE, y / EDGE, (info.width - 1 - x) / EDGE, (info.height - 1 - y) / EDGE);
      data[i + 3] = Math.round(255 * Math.max(0, Math.min(1, (paint - 4) / 30)) * Math.max(0, inside));
    }
  }
  await save("showpiece/cloud", await sharp(data, { raw: info }).png().toBuffer());
}

console.log(`Placeholder art written to ${out}`);
