import type { DatabaseCalendarFeed as DatabaseCalendarFeedType } from "@shared/types";
import type { DatabaseCalendarFeed } from "@server/models";

/**
 * Presents a calendar feed for the API. Neither the token nor its hash is
 * included.
 *
 * @param feed the feed to present.
 * @returns the public representation of the feed.
 */
export function presentDatabaseCalendarFeed(
  feed: DatabaseCalendarFeed
): DatabaseCalendarFeedType {
  return {
    id: feed.id,
    viewId: feed.viewId,
    databaseId: feed.databaseId,
    createdAt: feed.createdAt.toISOString(),
  };
}
