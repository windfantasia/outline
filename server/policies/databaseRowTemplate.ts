import { DatabaseRowTemplate, User } from "@server/models";
import { allow, can } from "./cancan";

// Row templates carry no permissions of their own, access follows the
// collection they belong to. The collection must be loaded on the template.

allow(User, "read", DatabaseRowTemplate, (actor, template) =>
  can(actor, "read", template?.collection)
);

allow(User, ["update", "delete"], DatabaseRowTemplate, (actor, template) =>
  can(actor, "update", template?.collection)
);
