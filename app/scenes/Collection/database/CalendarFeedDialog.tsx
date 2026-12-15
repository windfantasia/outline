import copy from "copy-to-clipboard";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { DatabaseCalendarFeed } from "@shared/types";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import Text from "~/components/Text";
import useStores from "~/hooks/useStores";
import { showError } from "./common";

type Props = {
  /** The calendar or timeline view the subscription address is of. */
  viewId: string;
};

/**
 * The dialog that manages the subscription address of a calendar or timeline
 * view, which lets a calendar app show the dated rows. The address is secret
 * and is only shown once, right after it was made.
 */
export const CalendarFeedDialog = observer(function CalendarFeedDialog_({
  viewId,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  // Undefined while the feeds are loading, null when the user has none.
  const [feed, setFeed] = useState<DatabaseCalendarFeed | null>();
  const [url, setUrl] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The change that waits for the user to confirm it.
  const [confirming, setConfirming] = useState<"recreate" | "off">();

  useEffect(() => {
    let cancelled = false;
    database
      .fetchCalendarFeeds(viewId)
      .then((feeds) => {
        if (!cancelled) {
          setFeed(feeds[0] ?? null);
        }
        return undefined;
      })
      .catch((err) => {
        if (!cancelled) {
          showError(err);
          setFeed(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [database, viewId]);

  const handleCreate = async () => {
    setBusy(true);
    try {
      const created = await database.createCalendarFeed(viewId);
      setFeed(created.feed);
      setUrl(created.url);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    const action = confirming;
    setConfirming(undefined);
    if (action === "recreate") {
      await handleCreate();
      return;
    }
    if (!feed) {
      return;
    }
    setBusy(true);
    try {
      await database.deleteCalendarFeed(feed.id);
      setFeed(null);
      setUrl(undefined);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = () => {
    if (url) {
      copy(url);
      toast.success(t("Link copied to clipboard"));
    }
  };

  if (feed === undefined) {
    return null;
  }

  return (
    <Flex column gap={16}>
      {url ? (
        <>
          <Text type="secondary" as="p">
            {t("Add this link to your calendar app to subscribe.")}
          </Text>
          <Flex gap={8} align="flex-end">
            <Input
              type="text"
              label={t("Subscription link")}
              labelHidden
              value={url}
              margin={0}
              flex
              readOnly
              onFocus={(ev) => {
                if (ev.target instanceof HTMLInputElement) {
                  ev.target.select();
                }
              }}
            />
            <Button type="button" onClick={handleCopy}>
              {t("Copy")}
            </Button>
          </Flex>
          <Text type="secondary" size="small" as="p">
            {t("This link is shown only once.")}{" "}
            {t("It is secret, so do not share it with other people.")}
          </Text>
        </>
      ) : (
        <Text type="secondary" as="p">
          {feed
            ? t(
                "The subscription link is on. The link was shown when it was created, so make a new one to see it again."
              )
            : t(
                "Create a link to show the dated rows of this view in your calendar app. It is secret, so do not share it with other people."
              )}
        </Text>
      )}
      {confirming && (
        <Text type="secondary" as="p" role="alert">
          {confirming === "recreate"
            ? t(
                "The current link will stop working. Calendars that use it will no longer update."
              )
            : t(
                "The link will stop working. Calendars that use it will no longer update."
              )}
        </Text>
      )}
      <Flex justify="flex-end" gap={8}>
        {confirming ? (
          <>
            <Button
              type="button"
              neutral
              onClick={() => setConfirming(undefined)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              danger={confirming === "off"}
              onClick={() => void handleConfirm()}
            >
              {confirming === "recreate" ? t("Create new link") : t("Turn off")}
            </Button>
          </>
        ) : feed ? (
          <>
            <Button
              type="button"
              neutral
              disabled={busy}
              onClick={() => setConfirming("off")}
            >
              {t("Turn off")}
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => setConfirming("recreate")}
            >
              {t("Create new link")}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void handleCreate()}
          >
            {t("Create link")}
          </Button>
        )}
      </Flex>
    </Flex>
  );
});
