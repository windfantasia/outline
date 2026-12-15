import { DatabaseRowTemplate, User } from "@server/models";
import { allow, can } from "./cancan";

// Row templates carry no permissions of their own, access follows the document of
// the database they belong to. The database and its document must be loaded
// on the template.

allow(User, "read", DatabaseRowTemplate, (actor, template) =>
  can(actor, "read", template?.database?.document)
);

allow(User, ["update", "delete"], DatabaseRowTemplate, (actor, template) =>
  can(actor, "update", template?.database?.document)
);
