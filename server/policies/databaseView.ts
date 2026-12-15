import { DatabaseView, User } from "@server/models";
import { allow, can } from "./cancan";

// Views carry no permissions of their own, access follows the document of
// the database they belong to. The database and its document must be loaded
// on the view.

allow(User, "read", DatabaseView, (actor, view) =>
  can(actor, "read", view?.database?.document)
);

allow(User, ["update", "delete"], DatabaseView, (actor, view) =>
  can(actor, "update", view?.database?.document)
);
