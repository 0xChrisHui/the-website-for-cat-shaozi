import { z } from "zod";

const launchSchema = z.strictObject({
  firstSubmissions: z.array(z.uuid()).length(3).refine((ids) => new Set(ids).size === 3),
  receivedAfter: z.iso.datetime(),
});

export type ShaoziLaunch = z.infer<typeof launchSchema>;

export function readShaoziLaunch(value = process.env.SHAOZI_SUBMISSIONS): ShaoziLaunch | undefined {
  return value ? launchSchema.parse(JSON.parse(value)) : undefined;
}
