import * as React from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { errToString } from "@shared/utils/error";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import env from "~/env";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { MattermostUtils } from "../../shared/MattermostUtils";

interface FormData {
  url: string;
  channel: string;
}

type Props = {
  /** The collection to post notifications for */
  collectionId: string;
};

/**
 * Dialog that collects an incoming webhook of a Mattermost channel and connects
 * it to a collection.
 */
export default function MattermostConnectDialog({ collectionId }: Props) {
  const { t } = useTranslation();
  const { dialogs, integrations } = useStores();
  const { register, handleSubmit, formState } = useForm<FormData>({
    defaultValues: { url: "", channel: "" },
  });

  const handleFormSubmit = React.useCallback(
    async (data: FormData) => {
      const url = data.url.trim();

      if (!MattermostUtils.isWebhookUrl(url, env.MATTERMOST_URL)) {
        toast.error(
          t("The webhook URL must start with {{ url }}", {
            url: `${env.MATTERMOST_URL}/hooks/`,
          })
        );
        return;
      }

      try {
        const res = await client.post("/mattermost.connect", {
          collectionId,
          url,
          channel: data.channel.trim() || undefined,
        });
        integrations.add(res.data);
        integrations.addPolicies(res.policies);
        toast.success(t("Collection connected"));
        dialogs.closeAllModals();
      } catch (err) {
        toast.error(errToString(err));
      }
    },
    [collectionId, dialogs, integrations, t]
  );

  return (
    <form onSubmit={handleSubmit(handleFormSubmit)}>
      <Flex column gap={12}>
        <Input
          label={t("Incoming webhook URL")}
          placeholder={`${env.MATTERMOST_URL}/hooks/…`}
          {...register("url")}
          required
          autoFocus
        />
        <Input
          label={t("Channel name (optional)")}
          {...register("channel")}
          maxLength={255}
        />
        <Flex justify="flex-end">
          <Button type="submit" disabled={formState.isSubmitting}>
            {formState.isSubmitting ? `${t("Connecting")}…` : t("Connect")}
          </Button>
        </Flex>
      </Flex>
    </form>
  );
}
