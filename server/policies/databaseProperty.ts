import { DatabaseProperty, User } from "@server/models";
import { allow, can } from "./cancan";

// Properties carry no permissions of their own, access follows the document of
// the database they belong to. The database and its document must be loaded
// on the property.

allow(User, "read", DatabaseProperty, (actor, property) =>
  can(actor, "read", property?.database?.document)
);

allow(User, ["update", "delete"], DatabaseProperty, (actor, property) =>
  can(actor, "update", property?.database?.document)
);
