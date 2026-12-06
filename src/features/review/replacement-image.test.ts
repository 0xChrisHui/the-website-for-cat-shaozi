import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { InvalidReplacement, ReplacementTooLarge, replacementImage } from "./replacement-image";

function request(bytes: Uint8Array, type: string) {
  return new Request("http://localhost/upload", {
    method: "POST", headers: { "content-type": type }, body: new Uint8Array(bytes),
  });
}

describe("replacement image decoding", () => {
  it("strips embedded metadata and limits display dimensions", async () => {
    const jpeg = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#986433" } })
      .withExif({ IFD0: { Artist: "synthetic" } }).jpeg().toBuffer();
    const image = await replacementImage(request(jpeg, "image/jpeg"));
    const info = await sharp(image).metadata();
    expect(info).toMatchObject({ format: "webp", width: 1600, height: 800 });
    expect(info.exif).toBeUndefined();
    expect(info.xmp).toBeUndefined();
    expect(info.icc).toBeUndefined();
  });

  it("rejects malformed and mislabeled content", async () => {
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: "black" } }).png().toBuffer();
    await expect(replacementImage(request(png, "image/jpeg"))).rejects.toBeInstanceOf(InvalidReplacement);
    await expect(replacementImage(request(new Uint8Array([0]), "image/png"))).rejects.toBeInstanceOf(InvalidReplacement);
  });

  it("enforces the byte limit without a Content-Length header", async () => {
    await expect(replacementImage(request(new Uint8Array(4 * 1024 * 1024 + 1), "image/webp")))
      .rejects.toBeInstanceOf(ReplacementTooLarge);
  });
});
