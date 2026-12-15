import type { Location } from "history";
import { observer } from "mobx-react";
import * as React from "react";
import styled from "styled-components";
import { useTranslation } from "react-i18next";
import type { DatabaseView } from "~/stores/DatabaseStore";
import { useViewLayouts } from "~/scenes/Collection/database/viewTypes";
import useStores from "~/hooks/useStores";
import { databaseViewSearch, isViewRowActive } from "./databaseViewRows";
import type { SidebarContextType } from "./SidebarContext";
import { useSidebarContext } from "./SidebarContext";
import SidebarLink from "./SidebarLink";

type Props = {
  /** The view that the row links to. */
  view: DatabaseView;
  /** Id of the database that the view belongs to. */
  databaseId: string;
  /** Indentation depth of the row. */
  depth: number;
};

/**
 * A row of the sidebar that opens a view of a database.
 */
export const DatabaseViewLink = observer(function DatabaseViewLink({
  view,
  databaseId,
  depth,
}: Props) {
  const { t } = useTranslation();
  const { documents, database } = useStores();
  const sidebarContext = useSidebarContext();
  const layouts = useViewLayouts();
  const layout = layouts.find((candidate) => candidate.type === view.type);

  const document = documents.get(databaseId);
  const databasePath =
    document?.path ?? database.databases.get(databaseId)?.url;
  const urlId = document?.urlId;

  const icon = layout ? <ViewIcon>{layout.icon}</ViewIcon> : undefined;

  const to = React.useMemo(
    () => ({
      pathname: databasePath ?? "",
      search: databaseViewSearch(view.id),
      state: { sidebarContext },
    }),
    [databasePath, view.id, sidebarContext]
  );

  const isActive = React.useCallback(
    (
      _match: unknown,
      location: Location<{ sidebarContext?: SidebarContextType }>
    ) => {
      if (location.state?.sidebarContext !== sidebarContext) {
        return false;
      }
      const isAtDatabase =
        location.pathname === databasePath ||
        (!!urlId && location.pathname.endsWith(urlId));

      return isViewRowActive({
        isAtDatabase,
        views: database.viewsFor(databaseId),
        viewId: view.id,
        search: location.search,
      });
    },
    [sidebarContext, databasePath, urlId, database, databaseId, view.id]
  );

  if (!databasePath) {
    return null;
  }

  return (
    <SidebarLink
      to={to}
      depth={depth}
      icon={icon}
      label={view.name || layout?.name || t("Untitled")}
      isActive={isActive}
      exact={false}
      scrollIntoViewIfNeeded={false}
    />
  );
});

// Matches the size of the other icons in the sidebar.
const ViewIcon = styled.span`
  display: flex;

  svg {
    width: 24px;
    height: 24px;
  }
`;
