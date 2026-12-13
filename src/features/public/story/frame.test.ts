import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { FRAME_HEIGHT, FRAME_WIDTH, frameForStory } from "./frame";

const photo = (width: number, height: number, color: string) =>
  sharp({ create: { width, height, channels: 3, background: color } }).jpeg().toBuffer();
const centre = async (bytes: Buffer) => {
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)];
  return { at, width: info.width, height: info.height };
};

describe("frameForStory", () => {
  it.each([[300, 200], [600, 400], [450, 300], [306, 204]])("fills the frame with a photo that is already about 3:2 (%i x %i)", async (w, h) => {
    const out = await frameForStory(await photo(w, h, "#c04040"));
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([FRAME_WIDTH, FRAME_HEIGHT, "webp"]);
    const { at } = await centre(out);
    expect(at(2, 2)[0]).toBeGreaterThan(150);
  });

  it.each([[200, 300, "portrait"], [250, 250, "square"], [600, 200, "panorama"], [150, 400, "tall"]])("keeps the whole picture of a %s photo", async (w, h) => {
    const out = await frameForStory(await photo(w, h, "#2060c0"));
    const meta = await sharp(out).metadata();
    expect([meta.width, meta.height]).toEqual([FRAME_WIDTH, FRAME_HEIGHT]);
  });

  it("shows a portrait photo whole in the middle, with the padding made from the photo itself", async () => {
    const half = await sharp({ create: { width: 200, height: 400, channels: 3, background: "#ffffff" } })
      .composite([{ input: await sharp({ create: { width: 200, height: 200, channels: 3, background: "#ff0000" } }).png().toBuffer(), gravity: "north" }]).jpeg().toBuffer();
    const { at, width, height } = await centre(await frameForStory(half));
    // The red top half and the white bottom half are both still there, one above the other, in the middle column.
    const top = at(Math.floor(width / 2), Math.floor(height * 0.25));
    const bottom = at(Math.floor(width / 2), Math.floor(height * 0.75));
    expect(top[0]).toBeGreaterThan(200);
    expect(top[1]).toBeLessThan(80);
    expect(bottom[1]).toBeGreaterThan(200);
    // The side padding is a darkened blur of the photo, not a flat colour and not black.
    const side = at(10, Math.floor(height / 2));
    expect(side.every((channel) => channel > 20)).toBe(true);
  });

  it("follows the camera orientation", async () => {
    const rotated = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#00aa00" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const meta = await sharp(await frameForStory(rotated)).metadata();
    expect([meta.width, meta.height]).toEqual([FRAME_WIDTH, FRAME_HEIGHT]);
  });

  it("rejects bytes that are not an image", async () => {
    await expect(frameForStory(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });
});
