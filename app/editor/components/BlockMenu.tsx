import { CalendarIcon, DocumentIcon, ShapesIcon } from "outline-icons";
import { cloneDeep } from "es-toolkit/compat";
import { observer } from "mobx-react";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Icon from "@shared/components/Icon";
import { EmbedDescriptor } from "@shared/editor/embeds";
import type { MenuItem } from "@shared/editor/types";
import { DatabasePropertyType, DatabaseViewType } from "@shared/types";
import { ProsemirrorHelper } from "@shared/utils/ProsemirrorHelper";
import { TextHelper } from "@shared/utils/TextHelper";
import useCurrentUser from "~/hooks/useCurrentUser";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { CollectionTab } from "~/scenes/Collection/components/Navigation";
import { collectionPath } from "~/utils/routeHelpers";
import getMenuItems from "../menus/block";
import { useEditor } from "./EditorContext";
import type { Props as SuggestionsMenuProps } from "./SuggestionsMenu";
import SuggestionsMenu from "./SuggestionsMenu";
import SuggestionsMenuItem from "./SuggestionsMenuItem";

/**
 * Hook that returns a template menu item with children for inserting template
 * content into the editor, or undefined if no templates are available.
 *
 * @param isActive whether the block menu is open, templates load when it is.
 */
function useTemplateMenuItem(isActive: boolean): MenuItem | undefined {
  const { t } = useTranslation();
  const user = useCurrentUser({ rejectOnEmpty: false });
  const { documents, templates: templatesStore } = useStores();
  const editor = useEditor();
  const documentId = editor.props.id;
  const document = documentId ? documents.get(documentId) : undefined;
  const collectionId = document?.collectionId;

  useEffect(() => {
    if (isActive && user) {
      void templatesStore.fetchAll.ifNeeded();
    }
  }, [isActive, user, templatesStore]);

  return useMemo(() => {
    if (!user) {
      return undefined;
    }

    const allTemplates = templatesStore.published.filter(
      (template) => !!template.data
    );
    const hasTemplates = allTemplates.some(
      (template) =>
        template.isWorkspaceTemplate || template.collectionId === collectionId
    );

    if (!hasTemplates) {
      return undefined;
    }

    const toMenuItem = (template: (typeof allTemplates)[0]): MenuItem => ({
      name: "noop",
      title: TextHelper.replaceTemplateVariables(template.displayTitle, user),
      icon: template.icon ? (
        <Icon
          value={template.icon}
          initial={template.initial}
          color={template.color ?? undefined}
        />
      ) : (
        <DocumentIcon />
      ),
      keywords: template.displayTitle,
      onClick: () => {
        const data = cloneDeep(template.data);
        ProsemirrorHelper.replaceTemplateVariables(data, user);
        editor.insertContent(data);
      },
    });

    const children = (): MenuItem[] => {
      const collectionTemplates = allTemplates.filter(
        (template) =>
          !template.isWorkspaceTemplate &&
          template.collectionId === collectionId
      );
      const workspaceTemplates = allTemplates.filter(
        (tmpl) => tmpl.isWorkspaceTemplate
      );

      const items: MenuItem[] = collectionTemplates.map(toMenuItem);

      if (collectionTemplates.length && workspaceTemplates.length) {
        items.push({ name: "separator" });
      }

      if (workspaceTemplates.length) {
        for (const template of workspaceTemplates) {
          items.push(toMenuItem(template));
        }
      }

      return items;
    };

    return {
      name: "noop",
      title: t("Templates"),
      icon: <ShapesIcon />,
      keywords: "template",
      children,
    } satisfies MenuItem;
  }, [user, templatesStore.published, collectionId, editor, t]);
}

/**
 * Hook that returns menu items that show a view of a database in the document.
 * One asks for the link of a view and embeds it, as the database view embed
 * does. The others, one per layout such as a calendar, add a view of that
 * layout to the collection of the document and embed it. They only appear when
 * searched for.
 *
 * @param embeds the embeds that are available in the editor.
 */
function useDatabaseViewMenuItems(embeds: EmbedDescriptor[]): MenuItem[] {
  const { t } = useTranslation();
  const { documents, collections, database } = useStores();
  const editor = useEditor();
  const documentId = editor.props.id;
  const document = documentId ? documents.get(documentId) : undefined;
  const collection = document?.collectionId
    ? collections.get(document.collectionId)
    : undefined;
  const can = usePolicy(collection);

  return useMemo(() => {
    const embed = embeds.find((item) => item.id === "database-view");
    if (!embed || embed.disabled) {
      return [];
    }

    const items: MenuItem[] = [
      new EmbedDescriptor(
        Object.assign({}, embed, {
          name: "embed",
          title: t("Database"),
          keywords: "database db view link 데이터베이스 디비 뷰 보기 링크",
          placeholder: t("Paste the link of a database view"),
          defaultHidden: true,
        })
      ) as unknown as MenuItem,
    ];

    if (!collection || !can.update) {
      return items;
    }

    const insert = async (type: DatabaseViewType, name: string) => {
      try {
        const needsDate =
          type === DatabaseViewType.Calendar ||
          type === DatabaseViewType.Timeline;
        if (needsDate) {
          await database.fetchSchema(collection.id);
          const hasDate = database
            .propertiesFor(collection.id)
            .some((property) => property.type === DatabasePropertyType.Date);
          if (!hasDate) {
            await database.createProperty(collection.id, {
              name: t("Date"),
              type: DatabasePropertyType.Date,
            });
          }
        }
        const view = await database.createView(collection.id, { name, type });
        const href = `${window.location.origin}${collectionPath(collection, CollectionTab.Database)}?view=${encodeURIComponent(view.id)}`;
        editor.commands.embed({ href });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    };

    const layouts = [
      {
        type: DatabaseViewType.Calendar,
        title: t("Calendar"),
        keywords: "calendar month week 달력 캘린더 일정",
        icon: <CalendarIcon />,
      },
      {
        type: DatabaseViewType.Timeline,
        title: t("Timeline"),
        keywords: "timeline gantt 타임라인 간트",
      },
      {
        type: DatabaseViewType.Board,
        title: t("Board"),
        keywords: "board kanban 보드 칸반",
      },
      {
        type: DatabaseViewType.Gallery,
        title: t("Gallery"),
        keywords: "gallery cards 갤러리 카드",
      },
    ];

    for (const layout of layouts) {
      items.push({
        name: "noop",
        title: layout.title,
        keywords: layout.keywords,
        icon: layout.icon ?? embed.icon,
        defaultHidden: true,
        onClick: () => void insert(layout.type, layout.title),
      });
    }
    return items;
  }, [embeds, t, collection, can.update, database, editor]);
}

type Props = Omit<SuggestionsMenuProps, "renderMenuItem" | "items"> &
  Required<Pick<SuggestionsMenuProps, "embeds">>;

function BlockMenu(props: Props) {
  const { t } = useTranslation();
  const { elementRef } = useEditor();
  const templateMenuItem = useTemplateMenuItem(props.isActive);

  const databaseViewItems = useDatabaseViewMenuItems(props.embeds);

  const items = useMemo(() => {
    const baseItems = [...getMenuItems(t, elementRef), ...databaseViewItems];

    if (!templateMenuItem) {
      return baseItems;
    }

    return [...baseItems, { name: "separator" } as MenuItem, templateMenuItem];
  }, [t, elementRef, templateMenuItem, databaseViewItems]);

  const renderMenuItem = useCallback<SuggestionsMenuProps["renderMenuItem"]>(
    (item, _index, options) => (
      <SuggestionsMenuItem
        {...options}
        icon={item.icon}
        title={item.title}
        shortcut={item.shortcut}
        disclosure={options.disclosure}
      />
    ),
    []
  );

  return (
    <SuggestionsMenu
      {...props}
      filterable
      trigger="/"
      renderMenuItem={renderMenuItem}
      items={items}
    />
  );
}

export default observer(BlockMenu);
