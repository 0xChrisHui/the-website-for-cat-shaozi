export const storyPhotos = [
  { itemId: "f5a5ce21-0b46-42eb-9edb-70e69443289b", originalVersion: "5b250296-6620-479e-939a-67bfe29ccff5" },
  { itemId: "5b8c686b-5a9e-4ce0-b0fb-80248f8d0332", originalVersion: "d7376039-5965-47e6-b018-bc85ffab0e0e" },
  { itemId: "82403391-429d-4603-839f-9fbec10f6c63", originalVersion: "c851fb39-415e-43f8-9ae4-5c3cc423a09b" },
  { itemId: "1c9d86c3-83a9-4c44-bab3-10f54634121c", originalVersion: "66a8a426-ca27-458f-a72e-9f846fe63df2" },
  { itemId: "19ac3e3a-e8af-4946-aa25-e05f6d9247d4", originalVersion: "1dcaa054-3a42-49a4-8392-6beaea72d994" },
  { itemId: "2200a953-139d-45ab-b4f3-ae86c80e2d45", originalVersion: "87159c8c-c36e-427c-ac00-4f319910ba7b" },
  { itemId: "8eacfacb-cd2e-4143-b337-12b6a25de084", originalVersion: "bbae261c-c2eb-4b5f-a56a-f7a7284273d5" },
  { itemId: "56b309b8-c45e-4ef9-8787-a78b05a42eeb", originalVersion: "230ec39c-442d-4b17-bf4d-c6432cfabe03" },
  { itemId: "9307c9a6-90ef-4ca1-b16b-8e01cd248412", originalVersion: "d8152ca0-ea5c-4b14-8efd-ba7f900fe25e" },
  { itemId: "e4df921c-8871-49b0-bc79-5b294302dff2", originalVersion: "7fec94ce-6ae8-4b0d-9efa-14dc28d09f78" },
  { itemId: "08206541-9578-4a82-9c81-5d4adf897bf2", originalVersion: "3e504808-0fd4-4f4d-b5ab-d65d3af4a35e" },
  { itemId: "9c576f81-871b-4dfc-b050-975a2845edc1", originalVersion: "e922d28e-9cef-42e5-8022-2f7d03c18ece" },
  { itemId: "2bf9b5d1-0e58-444d-8d7c-7d0309673bb7", originalVersion: "6a9c3caa-6cf4-4a98-8683-49cb74fa9afc" },
  { itemId: "e67c4d77-981c-49ad-9945-e608e6f72221", originalVersion: "ba6c7917-93a6-4e00-8d48-09aeb2a887f5" },
  { itemId: "d3d7dbf3-7fd5-44e5-bd7c-74e9e928707f", originalVersion: "ec6f85a9-8967-4422-b75a-fb29e8257579" },
] as const;

export const storyDiaries = [
  "10bc2f67-b6ec-4657-821e-8f48497d3563",
  "8e7e1df6-51a1-4066-b071-3e0e03407ea5",
  "2808d61a-cdb6-4d6e-bb61-6dfdde8c8200",
  "671f1040-2908-4459-8290-6608501a810a",
  "e31b409d-0083-411f-9d98-e20a4e0caa3f",
  "62bc2cbe-5af8-4151-9ed1-ae8174492c3f",
  "c7a3aaa5-bd90-42c4-9a40-8dd079e6dc3c",
  "9ddf8c35-3854-4be9-836a-9a8754b66ec5",
  "08a6c17b-535c-48de-a90d-32e983ceac39",
  "cbd3698e-2641-46f2-ae01-34e1cb9ccbbb",
] as const;

export const scenePhotoIndices = [0, 2, 3, 5, 6, 7, 8, 11, 12, 13] as const;
export const storyItemIds = [...storyPhotos.map(({ itemId }) => itemId), ...storyDiaries];

const furMaps = ["smooth", "lift"] as const;
const textureVariants = new Map<number, readonly string[]>([
  [4, furMaps], [7, ["flap", "reveal"]], [8, furMaps], [9, furMaps], [10, furMaps],
  [12, furMaps], [13, furMaps], [14, furMaps], [15, furMaps],
]);

export function storyTexture(name: string) {
  const match = /^photo-(\d{2})-([a-z]+)\.(webp|jpg)$/.exec(name);
  if (!match) return null;
  const [, number, variant, extension] = match;
  if (!number || !variant || !extension) return null;
  const photoNumber = Number(number);
  const photo = storyPhotos[photoNumber - 1];
  if (!photo || !textureVariants.get(photoNumber)?.includes(variant) || extension !== (variant === "flap" ? "jpg" : "webp")) return null;
  return {
    photo,
    key: "memorial/story-textures/v1/" + number + "-" + variant,
    type: extension === "jpg" ? "image/jpeg" : "image/webp",
  };
}
