import * as React from "react";
import { useTranslation } from "react-i18next";
import { CopyButton } from "~/scenes/Settings/components/CopyButton";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import Text from "~/components/Text";

type Props = {
  /** The id of the input, matching the name of the surrounding setting row */
  id: string;
  /** The accessible label of the input */
  label: string;
  /** Whether the feature using this URL is configured on the server */
  enabled: boolean;
  /** The URL to be registered in Mattermost */
  url: string;
};

/**
 * Shows whether a Mattermost feature is configured, along with the URL to
 * register for it in Mattermost.
 */
export default function MattermostUrlField({ id, label, enabled, url }: Props) {
  const { t } = useTranslation();

  const handleFocus = React.useCallback((ev: React.SyntheticEvent) => {
    (ev.target as HTMLInputElement).select();
  }, []);

  return (
    <Flex column gap={4}>
      <Text type="secondary">{enabled ? t("Enabled") : t("Disabled")}</Text>
      <Input
        id={id}
        label={label}
        labelHidden
        value={url}
        onFocus={handleFocus}
        readOnly
      >
        <CopyButton
          value={url}
          success={t("Link copied to clipboard")}
          tooltip={t("Copy URL")}
        />
      </Input>
    </Flex>
  );
}
