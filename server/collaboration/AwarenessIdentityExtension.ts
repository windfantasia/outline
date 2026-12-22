import type { Extension, beforeHandleMessagePayload } from "@hocuspocus/server";
import { MessageType } from "@hocuspocus/server";
import {
  createDecoder,
  readVarString,
  readVarUint,
  readVarUint8Array,
} from "lib0/decoding";
import { AuthorizationFailed } from "@shared/collaboration/CloseEvents";
import Logger from "@server/logging/Logger";
import type { withContext } from "./types";

interface AwarenessUserField {
  id?: unknown;
}

interface AwarenessState {
  user?: AwarenessUserField;
}

/**
 * Enforces that awareness updates sent by a client are valid.
 *
 * Clients control their own awareness - the raw message is inspected before it
 * is applied so a forged state is never broadcast. An entry that describes
 * another client is dropped from the message, as the provider also relays the
 * states it received from its peers. The connection is only closed when a
 * client forges the identity of a client id it owns itself.
 */
export default class AwarenessIdentityExtension implements Extension {
  async beforeHandleMessage({
    document,
    documentName,
    socketId,
    context,
    update,
  }: withContext<beforeHandleMessagePayload>) {
    // At runtime this is an ArrayBuffer or a Buffer, despite the Uint8Array
    // type. A view is needed, not a copy, as dropped entries are rewritten in
    // the message that is handled afterwards.
    const bytes = ArrayBuffer.isView(update)
      ? new Uint8Array(update.buffer, update.byteOffset, update.byteLength)
      : new Uint8Array(update);
    const decoder = createDecoder(bytes);
    if (readVarUint(decoder) !== MessageType.Awareness) {
      return;
    }

    const authUser = context.user;
    if (!authUser) {
      return;
    }

    // For performance, this is kept low-level
    const payload = createDecoder(readVarUint8Array(decoder));
    const count = readVarUint(payload);

    for (let i = 0; i < count; i++) {
      const clientId = readVarUint(payload);
      const clockStart = payload.pos;
      readVarUint(payload);
      const clockEnd = payload.pos;
      const encoded = readVarString(payload);

      const owner = this.findClientOwner(document, clientId);
      if (owner !== undefined && owner !== socketId) {
        // A state relayed for a client that another connection owns.
        this.dropEntry(payload.arr, clockStart, clockEnd);
        continue;
      }

      if (encoded === "null") {
        continue;
      }

      const state: AwarenessState | null = JSON.parse(encoded);
      const claimedUser = state?.user;
      if (!claimedUser || claimedUser.id === authUser.id) {
        continue;
      }

      if (owner === undefined) {
        // The client id is not known, which is the case for the state of a
        // peer that has since disconnected. It must not be applied either way.
        Logger.debug(
          "multiplayer",
          "Dropping awareness state that does not match the connection",
          {
            documentName,
            socketId,
            clientId,
            authenticatedUserId: authUser.id,
          }
        );
        this.dropEntry(payload.arr, clockStart, clockEnd);
        continue;
      }

      Logger.warn("Awareness identity mismatch, closing connection", {
        documentName,
        socketId,
        clientId,
        claimedUserId: JSON.stringify(claimedUser.id),
        authenticatedUserId: authUser.id,
      });
      throw AuthorizationFailed;
    }
  }

  /**
   * Makes an entry of an awareness update a no-op by setting its clock to zero,
   * which is never newer than the clock a receiver holds. The clock is written
   * in the same number of bytes, so that the rest of the message is unchanged.
   *
   * @param bytes the bytes of the awareness update.
   * @param start the position of the first byte of the clock.
   * @param end the position after the last byte of the clock.
   */
  private dropEntry(bytes: Uint8Array, start: number, end: number) {
    for (let pos = start; pos < end; pos++) {
      bytes[pos] = pos === end - 1 ? 0x00 : 0x80;
    }
  }

  private findClientOwner(
    document: beforeHandleMessagePayload["document"],
    clientId: number
  ): string | undefined {
    for (const entry of document.connections.values()) {
      if (entry.clients.has(clientId)) {
        return entry.connection.socketId;
      }
    }
    return undefined;
  }
}
