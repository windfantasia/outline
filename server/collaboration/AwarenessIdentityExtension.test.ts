import { OutgoingMessage } from "@hocuspocus/server";
import type { beforeHandleMessagePayload } from "@hocuspocus/server";
import { createDecoder, readVarUint, readVarUint8Array } from "lib0/decoding";
import { Awareness, applyAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { AuthorizationFailed } from "@shared/collaboration/CloseEvents";
import AwarenessIdentityExtension from "./AwarenessIdentityExtension";

describe("AwarenessIdentityExtension", () => {
  const extension = new AwarenessIdentityExtension();
  const documentName = "test";

  const encode = (clientId: number, state: Record<string, unknown> | null) => {
    const awareness = new Awareness(new Y.Doc());
    if (state !== null) {
      awareness.states.set(clientId, state);
    }
    awareness.meta.set(clientId, { clock: 1, lastUpdated: 0 });
    return new OutgoingMessage()
      .createAwarenessUpdateMessage(awareness, [clientId])
      .toUint8Array();
  };

  // The states a receiver holds after the message is handled.
  const applied = (update: ArrayBuffer) => {
    const decoder = createDecoder(new Uint8Array(update));
    readVarUint(decoder);
    const awareness = new Awareness(new Y.Doc());
    awareness.setLocalState(null);
    applyAwarenessUpdate(awareness, readVarUint8Array(decoder), "test");
    return awareness.getStates();
  };

  // Hocuspocus passes the raw websocket ArrayBuffer to the hook.
  const toArrayBuffer = (bytes: Uint8Array) => bytes.slice().buffer;

  const buildPayload = (
    socketId: string,
    userId: string,
    update: ArrayBuffer,
    connections: Array<{ socketId: string; clients: number[] }>
  ) => {
    const document = {
      name: documentName,
      connections: new Map(
        connections.map((c) => [
          c.socketId,
          { clients: new Set(c.clients), connection: { socketId: c.socketId } },
        ])
      ),
    };

    return {
      document,
      documentName,
      socketId,
      context: { user: { id: userId } },
      update,
    } as unknown as beforeHandleMessagePayload;
  };

  it("should allow a state that matches the authenticated user", async () => {
    const payload = buildPayload(
      "a",
      "user-1",
      toArrayBuffer(encode(1, { user: { id: "user-1" } })),
      [{ socketId: "a", clients: [1] }]
    );
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
  });

  it("should allow a new client id that nobody owns yet", async () => {
    const payload = buildPayload(
      "a",
      "user-1",
      toArrayBuffer(encode(7, { user: { id: "user-1" } })),
      [
        { socketId: "a", clients: [] },
        { socketId: "b", clients: [2] },
      ]
    );
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
  });

  it("should reject a state claiming another user id", async () => {
    const payload = buildPayload(
      "a",
      "user-1",
      toArrayBuffer(encode(1, { user: { id: "user-2" } })),
      [{ socketId: "a", clients: [1] }]
    );
    await expect(extension.beforeHandleMessage(payload)).rejects.toBe(
      AuthorizationFailed
    );
  });

  it("should drop a state for a client id owned by another connection", async () => {
    const update = toArrayBuffer(encode(2, { user: { id: "user-2" } }));
    expect(applied(update.slice(0)).has(2)).toBe(true);

    const payload = buildPayload("a", "user-1", update, [
      { socketId: "a", clients: [1] },
      { socketId: "b", clients: [2] },
    ]);
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
    expect(applied(update).has(2)).toBe(false);
  });

  it("should drop a state of another user for a client id nobody owns", async () => {
    const update = toArrayBuffer(encode(9, { user: { id: "user-2" } }));
    const payload = buildPayload("a", "user-1", update, [
      { socketId: "a", clients: [1] },
    ]);
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
    expect(applied(update).has(9)).toBe(false);
  });

  it("should drop only the entries of other clients", async () => {
    const awareness = new Awareness(new Y.Doc());
    awareness.states.set(1, { user: { id: "user-1" } });
    awareness.states.set(2, { user: { id: "user-2" } });
    awareness.meta.set(1, { clock: 300, lastUpdated: 0 });
    awareness.meta.set(2, { clock: 300, lastUpdated: 0 });
    const update = toArrayBuffer(
      new OutgoingMessage()
        .createAwarenessUpdateMessage(awareness, [2, 1])
        .toUint8Array()
    );
    const payload = buildPayload("a", "user-1", update, [
      { socketId: "a", clients: [1] },
      { socketId: "b", clients: [2] },
    ]);
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();

    const states = applied(update);
    expect(states.has(2)).toBe(false);
    expect(states.get(1)).toEqual({ user: { id: "user-1" } });
  });

  it("should rewrite the message when it is passed as a Buffer", async () => {
    const buffer = Buffer.from(encode(2, { user: { id: "user-2" } }));
    const payload = buildPayload(
      "a",
      "user-1",
      buffer as unknown as ArrayBuffer,
      [
        { socketId: "a", clients: [1] },
        { socketId: "b", clients: [2] },
      ]
    );
    await extension.beforeHandleMessage(payload);
    expect(applied(new Uint8Array(buffer).buffer).has(2)).toBe(false);
  });

  it("should allow a removal of the connection's own client id", async () => {
    const payload = buildPayload(
      "a",
      "user-1",
      toArrayBuffer(encode(1, null)),
      [
        { socketId: "a", clients: [1] },
        { socketId: "b", clients: [2] },
      ]
    );
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
  });

  it("should drop a removal of a client id owned by another connection", async () => {
    const update = toArrayBuffer(encode(2, null));
    const payload = buildPayload("a", "user-1", update, [
      { socketId: "a", clients: [1] },
      { socketId: "b", clients: [2] },
    ]);
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();

    const receiver = new Awareness(new Y.Doc());
    receiver.states.set(2, { user: { id: "user-2" } });
    receiver.meta.set(2, { clock: 1, lastUpdated: 0 });
    const decoder = createDecoder(new Uint8Array(update));
    readVarUint(decoder);
    applyAwarenessUpdate(receiver, readVarUint8Array(decoder), "test");
    expect(receiver.getStates().has(2)).toBe(true);
  });

  it("should reject a forged state with a non-canonical message type", async () => {
    const update = encode(1, { user: { id: "user-2" } });
    const nonCanonical = new Uint8Array([0x81, 0x00, ...update.subarray(1)]);
    const payload = buildPayload("a", "user-1", nonCanonical.buffer, [
      { socketId: "a", clients: [1] },
    ]);
    await expect(extension.beforeHandleMessage(payload)).rejects.toBe(
      AuthorizationFailed
    );
  });

  it("should ignore non-awareness messages", async () => {
    const payload = buildPayload(
      "a",
      "user-1",
      toArrayBuffer(new Uint8Array([0, 0])),
      [{ socketId: "a", clients: [1] }]
    );
    await expect(
      extension.beforeHandleMessage(payload)
    ).resolves.toBeUndefined();
  });
});
