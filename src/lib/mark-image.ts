/** Turns the photo of a signature or a stamp on white paper into a cropped PNG with a transparent background. */

const WORK_SIDE = 1200;
const OUTPUT_SIDE = 700;
const GRID = 8;

export async function prepareMarkImage(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Cette image ne peut pas etre lue. Choisissez une photo JPG ou PNG.");
  }
  const scale = Math.min(1, WORK_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Cette image ne peut pas etre preparee.");
  // On white: an image already cut out may still hold some grey paper inside.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const picture = context.getImageData(0, 0, canvas.width, canvas.height);
  removePaper(picture);
  const box = inkBounds(picture);
  if (!box) {
    throw new Error("Rien n'est visible sur cette image. Reprenez la photo de plus pres, avec un stylo plus fonce.");
  }
  if (box.share > 0.6) {
    throw new Error("Le fond de cette photo n'est pas assez blanc. Reprenez-la sur une feuille blanche, sans ombre.");
  }
  context.putImageData(picture, 0, 0);

  const outputScale = Math.min(1, OUTPUT_SIDE / Math.max(box.width, box.height));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(box.width * outputScale));
  output.height = Math.max(1, Math.round(box.height * outputScale));
  const outputContext = output.getContext("2d");
  if (!outputContext) throw new Error("Cette image ne peut pas etre preparee.");
  outputContext.imageSmoothingQuality = "high";
  outputContext.drawImage(canvas, box.left, box.top, box.width, box.height, 0, 0, output.width, output.height);
  return output.toDataURL("image/png");
}

/** Each pixel is compared with the paper around it, so a photo lit from one side works too. */
function removePaper({ data, width, height }: ImageData) {
  const paper: number[][] = [];
  for (let channel = 0; channel < 3; channel += 1) {
    const cells: number[] = [];
    for (let row = 0; row < GRID; row += 1) {
      for (let column = 0; column < GRID; column += 1) {
        const values: number[] = [];
        const top = Math.floor((row * height) / GRID);
        const bottom = Math.max(top + 1, Math.floor(((row + 1) * height) / GRID));
        const left = Math.floor((column * width) / GRID);
        const right = Math.max(left + 1, Math.floor(((column + 1) * width) / GRID));
        const step = Math.max(1, Math.floor((right - left) / 30));
        for (let y = top; y < bottom; y += step) {
          for (let x = left; x < right; x += step) values.push(data[(y * width + x) * 4 + channel]);
        }
        values.sort((a, b) => a - b);
        cells.push(values[Math.floor(values.length * 0.85)]);
      }
    }
    // A cell filled with ink must not pass for paper.
    const brightest = [...cells].sort((a, b) => a - b)[Math.floor(cells.length * 0.75)];
    paper.push(cells.map((value) => Math.max(1, value, brightest * 0.6)));
  }

  const paperAt = (channel: number, x: number, y: number) => {
    const column = Math.min(GRID - 1, Math.max(0, ((x + 0.5) / width) * GRID - 0.5));
    const row = Math.min(GRID - 1, Math.max(0, ((y + 0.5) / height) * GRID - 0.5));
    const left = Math.floor(column);
    const top = Math.floor(row);
    const right = Math.min(GRID - 1, left + 1);
    const bottom = Math.min(GRID - 1, top + 1);
    const cells = paper[channel];
    const upper = cells[top * GRID + left] * (1 - column + left) + cells[top * GRID + right] * (column - left);
    const lower = cells[bottom * GRID + left] * (1 - column + left) + cells[bottom * GRID + right] * (column - left);
    return upper * (1 - row + top) + lower * (row - top);
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const ratios = [0, 1, 2].map((channel) => Math.min(1, data[index + channel] / paperAt(channel, x, y)));
      // Darkest channel: keeps blue, red or violet ink as well as black.
      const ink = 1 - Math.min(...ratios);
      const alpha = Math.min(1, Math.max(0, (ink - 0.1) / 0.18));
      for (let channel = 0; channel < 3; channel += 1) {
        // Colour of the ink alone, without the paper seen through it.
        data[index + channel] = alpha > 0 ? Math.max(0, Math.min(255, Math.round(((ratios[channel] - (1 - alpha)) / alpha) * 255))) : 255;
      }
      data[index + 3] = Math.round(alpha * 255);
    }
  }
}

/** Area holding the ink; a few isolated specks of dust are ignored. */
function inkBounds({ data, width, height }: ImageData) {
  const columns = new Array<number>(width).fill(0);
  const rows = new Array<number>(height).fill(0);
  let total = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 90) continue;
      columns[x] += 1;
      rows[y] += 1;
      total += 1;
    }
  }
  const first = (counts: number[]) => counts.findIndex((count) => count >= 2);
  const last = (counts: number[]) => counts.length - 1 - [...counts].reverse().findIndex((count) => count >= 2);
  if (total < 60 || first(columns) < 0 || first(rows) < 0) return null;
  const margin = 6;
  const left = Math.max(0, first(columns) - margin);
  const top = Math.max(0, first(rows) - margin);
  const right = Math.min(width - 1, last(columns) + margin);
  const bottom = Math.min(height - 1, last(rows) + margin);
  return { left, top, width: right - left + 1, height: bottom - top + 1, share: total / (width * height) };
}
