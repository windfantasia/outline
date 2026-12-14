import { DatabaseProperty, User } from "@server/models";
import { allow, can } from "./cancan";

// Properties carry no permissions of their own, access follows the collection
// they are defined on. The collection must be loaded on the property.

allow(User, "read", DatabaseProperty, (actor, property) =>
  can(actor, "read", property?.collection)
);

allow(User, ["update", "delete"], DatabaseProperty, (actor, property) =>
  can(actor, "update", property?.collection)
);
