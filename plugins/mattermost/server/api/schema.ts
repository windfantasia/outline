import { z } from "zod";

export const HooksMattermostCommandSchema = z.object({
  body: z.object({
    // A missing token is rejected by the token check rather than validation.
    token: z.string().prefault(""),
    user_id: z.string(),
    text: z.string().prefault(""),
  }),
});

export type HooksMattermostCommandReq = z.infer<
  typeof HooksMattermostCommandSchema
>;

export const MattermostConnectSchema = z.object({
  body: z.object({
    /** The collection that notifications are sent for */
    collectionId: z.uuid(),

    /** The URL of the Mattermost incoming webhook */
    url: z.string(),

    /** The name of the channel, for display only */
    channel: z.string().trim().max(255).optional(),
  }),
});

export type MattermostConnectReq = z.infer<typeof MattermostConnectSchema>;
