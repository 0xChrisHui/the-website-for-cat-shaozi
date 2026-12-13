import sharp from "sharp";

/** The size the story engine works in. Every photo it shows is this shape. */
export const FRAME_WIDTH = 760;
export const FRAME_HEIGHT = 504;
const RATIO = FRAME_WIDTH / FRAME_HEIGHT;
/** A photo this close to the frame shape is simply filled in. Anything else keeps all of its picture. */
const CLOSE_ENOUGH = 0.04;

/**
 * Puts any photo into the engine's frame. A photo that is already about 3:2 fills it. Any other shape is shown
 * whole, centred over a blurred, darkened copy of itself, so nothing is cropped away, least of all the cat.
 */
export async function frameForStory(input: Uint8Array): Promise<Buffer> {
  const source = sharp(input, { failOn: "none" }).rotate();
  const { width, height } = await source.clone().metadata();
  if (!width || !height) throw new Error("Unreadable photo");
  const ratio = width / height;
  if (Math.abs(ratio - RATIO) / RATIO <= CLOSE_ENOUGH) {
    return source.resize(FRAME_WIDTH, FRAME_HEIGHT, { fit: "cover" }).webp({ quality: 88 }).toBuffer();
  }
  const background = await source.clone().resize(FRAME_WIDTH, FRAME_HEIGHT, { fit: "cover" }).blur(28).modulate({ brightness: 0.96, saturation: 0.95 }).toBuffer();
  const photo = await source.clone().resize(FRAME_WIDTH, FRAME_HEIGHT, { fit: "inside" }).toBuffer();
  return sharp(background).composite([{ input: photo, gravity: "centre" }]).webp({ quality: 88 }).toBuffer();
}
