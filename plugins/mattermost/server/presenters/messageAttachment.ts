import type { Document, Collection, Team } from "@server/models";

/**
 * Presents a document as a Mattermost message attachment.
 *
 * @param document the document to present.
 * @param team the team that the document belongs to.
 * @param collection the collection that the document belongs to, if any.
 * @param context the search context, the document summary is used otherwise.
 * @returns the message attachment.
 */
export function presentMessageAttachment(
  document: Document,
  team: Team,
  collection?: Collection | null,
  context?: string
) {
  // the context contains <b> tags around search terms, we convert them here
  // to the markdown format that Mattermost expects to receive.
  const text = context
    ? context.replace(/<\/?b>/g, "**").replace(/\n/g, "")
    : document.getSummary();

  return {
    color: collection?.color,
    title: document.displayTitle,
    title_link: `${team.url}${document.url}`,
    footer: collection?.name,
    text,
  };
}
