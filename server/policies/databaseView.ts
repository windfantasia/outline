import { DatabaseView, User } from "@server/models";
import { allow, can } from "./cancan";

// Views carry no permissions of their own, access follows the collection they
// belong to. The collection must be loaded on the view.

allow(User, "read", DatabaseView, (actor, view) =>
  can(actor, "read", view?.collection)
);

allow(User, ["update", "delete"], DatabaseView, (actor, view) =>
  can(actor, "update", view?.collection)
);
