import {
  Action,
  ActionPanel,
  closeMainWindow,
  Color,
  Icon,
  List,
  open,
  PopToRootType,
  showToast,
  Toast,
} from "@raycast/api";
import { useEffect, useState, useSyncExternalStore } from "react";

import {
  type AgendaControl,
  agendaControl,
  type AgendaRaycast,
} from "./agenda-control";
import {
  type AgendaScreen,
  type Mark,
  type Notice,
  type RowAction,
  screenOf,
} from "./agenda-view";
import { IVY_APP, run } from "./lib/ivy";

const raycast: AgendaRaycast = {
  showMessage: ({ kind, title, detail }) => {
    // Raycast has no style for a remark. Nothing has failed, so it is not drawn as a failure.
    const style =
      kind === "failure" ? Toast.Style.Failure : Toast.Style.Success;
    void showToast({ style, title, message: detail });
  },
  open,
  // Without `Immediate` Raycast follows its own setting, and can show the old list again after the task was edited in
  // Ivy (E13.4).
  closeWindow: () =>
    closeMainWindow({ popToRootType: PopToRootType.Immediate }),
};

/**
 * Raycast and React only. What is shown comes from `agenda-view.ts`, when it changes from `agenda-control.ts`; both are
 * tested outside Raycast, this file is checked by hand.
 */
export default function Agenda() {
  const [control] = useState(() => agendaControl(run, raycast));
  const screen = screenOf(
    useSyncExternalStore(control.subscribe, control.state),
  );

  useEffect(() => {
    control.start();
    return control.stop;
  }, [control]);

  // One `List` for every screen, so what is typed while reading stays typed. Every screen without rows has an
  // `EmptyView`, or Raycast says "No Results" once something is typed (E11.7). `keepSectionOrder`: without it Raycast
  // may put the day with the best match first, and the list is no longer in date order (E10.5).
  return (
    <List
      isLoading={screen.loading}
      filtering={{ keepSectionOrder: true }}
      searchBarPlaceholder="Filter by title or interest"
    >
      {contentOf(screen, control)}
    </List>
  );
}

function contentOf(
  screen: AgendaScreen,
  { tryAgain, press }: Pick<AgendaControl, "tryAgain" | "press">,
) {
  switch (screen.kind) {
    case "reading":
      return <List.EmptyView icon={Icon.Hourglass} title={screen.title} />;
    case "failed":
      return (
        <List.EmptyView
          icon={Icon.Warning}
          title={screen.title}
          description={screen.description}
          actions={
            <ActionPanel>
              <Action
                title="Try Again"
                icon={Icon.ArrowClockwise}
                onAction={tryAgain}
              />
            </ActionPanel>
          }
        />
      );
    case "empty":
      if (screen.notice) return drawNotice(screen.notice);
      return <List.EmptyView icon={Icon.Calendar} title={screen.title} />;
    case "list":
      return (
        <>
          {screen.notice && drawNotice(screen.notice)}
          {screen.sections.map((section) => (
            <List.Section key={section.day} title={section.heading}>
              {section.rows.map((row) => (
                <List.Item
                  key={row.id}
                  id={row.id}
                  title={row.title}
                  keywords={row.keywords}
                  accessories={row.marks.map(accessoryOf)}
                  actions={
                    <ActionPanel>
                      {row.actions.map((action) => drawAction(action, press))}
                    </ActionPanel>
                  }
                />
              ))}
            </List.Section>
          ))}
        </>
      );
  }
}

/** Raycast closes its window once `Action.Open` has opened Ivy. The checks go on and take the notice away (E21.4). */
const openIvy = (
  <ActionPanel>
    <Action.Open title="Open Ivy" icon={Icon.AppWindow} target={IVY_APP} />
  </ActionPanel>
);

/** The row, and what takes its place when nothing matches the search: Raycast draws an `EmptyView` only then. */
function drawNotice(notice: Notice) {
  return (
    <>
      <List.Section title={notice.heading}>
        <List.Item
          id="ivy-not-running"
          icon={Icon.Warning}
          title={notice.title}
          subtitle={notice.subtitle}
          actions={openIvy}
        />
      </List.Section>
      <List.EmptyView
        icon={Icon.Warning}
        title={notice.noResults.title}
        description={notice.noResults.description}
        actions={openIvy}
      />
    </>
  );
}

const ACTION_ICONS: Record<RowAction["name"], Icon> = {
  open: Icon.AppWindow,
  complete: Icon.CheckCircle,
  completeOn: Icon.Calendar,
  moveToDay: Icon.Calendar,
  moveToTomorrow: Icon.ArrowRight,
  moveToIdeas: Icon.LightBulb,
};

function drawAction(action: RowAction, press: AgendaControl["press"]) {
  const { name, title, shortcut } = action;
  const icon = ACTION_ICONS[name];
  if (action.kind === "pick") {
    return (
      <Action.PickDate
        key={name}
        title={title}
        icon={icon}
        shortcut={shortcut}
        type={Action.PickDate.Type.Date}
        min={action.min}
        max={action.max}
        onChange={(date) => press(action, date)}
      />
    );
  }
  return (
    <Action
      key={name}
      title={title}
      icon={icon}
      shortcut={shortcut}
      onAction={() => press(action)}
    />
  );
}

function accessoryOf(mark: Mark): List.Item.Accessory {
  switch (mark.kind) {
    case "supertask":
      return {
        icon: { source: Icon.Star, tintColor: Color.Yellow },
        tooltip: "Supertask",
      };
    case "repeat":
      return { icon: Icon.Repeat, text: mark.text };
    case "time":
      return { text: mark.text, tooltip: "Time" };
    case "notes":
      return { icon: Icon.Snippets, tooltip: "Has notes" };
    case "interest":
      return { text: mark.text, tooltip: "Interest" };
  }
}
