import crypto from "node:crypto";
import type { InferAttributes, InferCreationAttributes } from "sequelize";
import {
  BelongsTo,
  Column,
  DataType,
  ForeignKey,
  Table,
} from "sequelize-typescript";
import Database from "./Database";
import DatabaseView from "./DatabaseView";
import Team from "./Team";
import User from "./User";
import IdModel from "./base/IdModel";

/**
 * A calendar feed of a user: a secret address that publishes a calendar view
 * of a database as an iCalendar file. Only the hash of the token of the
 * address is stored, the token itself is shown once when the feed is created.
 */
@Table({
  tableName: "database_calendar_feeds",
  modelName: "database_calendar_feed",
})
class DatabaseCalendarFeed extends IdModel<
  InferAttributes<DatabaseCalendarFeed>,
  Partial<InferCreationAttributes<DatabaseCalendarFeed>>
> {
  /** The SHA-256 hash of the token of the feed, as hex. */
  @Column(DataType.STRING)
  tokenHash: string;

  // associations

  /** The database of the view, which is the id of its document. */
  @BelongsTo(() => Database, "databaseId")
  database: Database;

  @ForeignKey(() => Database)
  @Column(DataType.UUID)
  databaseId: string;

  /** The calendar view the feed publishes. */
  @BelongsTo(() => DatabaseView, "viewId")
  view: DatabaseView;

  @ForeignKey(() => DatabaseView)
  @Column(DataType.UUID)
  viewId: string;

  /** The user the feed belongs to, whose access limits the rows. */
  @BelongsTo(() => User, "userId")
  user: User;

  @ForeignKey(() => User)
  @Column(DataType.UUID)
  userId: string;

  @BelongsTo(() => Team, "teamId")
  team: Team;

  @ForeignKey(() => Team)
  @Column(DataType.UUID)
  teamId: string;

  /**
   * Hashes the token of a feed, as it is stored and looked up.
   *
   * @param token the token of the feed.
   * @returns the SHA-256 hash of the token as hex.
   */
  static hashToken(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  /**
   * Generates a new random token for a feed.
   *
   * @returns the token, 32 random bytes as base64url.
   */
  static generateToken(): string {
    return crypto.randomBytes(32).toString("base64url");
  }
}

export default DatabaseCalendarFeed;
