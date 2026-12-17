# Free4Talk External App Integration Protocol

## 1. Overview

Free4Talk allows third-party developers to build External Apps that run inside Free4Talk rooms.

An External App is loaded inside an iframe. It communicates with Free4Talk Main through the browser's `window.postMessage` API.

This document describes:

- Communication between External Apps and Free4Talk Main.
- Message formats and supported commands.
- Participant roles and application state.
- TCP and UDP messaging between participants.
- Rendering participant names and avatars using Free4Talk's profile iframe.

The protocol described here is independent of any JavaScript SDK. Developers can implement it directly using `window.postMessage`.

## 2. Communication Architecture

There are two main communication directions:

**External App → Free4Talk Main**

```js
window.parent.postMessage(
  {
    cmd: 'COMMAND_NAME',
    // Command-specific fields
  },
  PARENT_ORIGIN
);
```

**Free4Talk Main → External App**

```js
externalAppIframe.contentWindow.postMessage(
  {
    cmd: 'COMMAND_NAME',
    from: 'participant-id',
    data: {},
  },
  EXTERNAL_APP_ORIGIN
);
```

### Security requirements

Both sides must validate incoming messages:

- Check `event.source` to ensure the message comes from the expected window.
- Check `event.origin` against the expected origin.
- Use an explicit `targetOrigin` when sending messages. Never use `'*'` for production communication.

Example validation inside an External App:

```js
window.addEventListener('message', event => {
  if (event.source !== window.parent) {
    return;
  }

  if (event.origin !== PARENT_ORIGIN) {
    return;
  }

  const message = event.data;

  // Handle the message.
});
```

## 3. Participant Roles

Every participant in an External App session has one of the following roles:

| Role    | Description                                                 |
| ------- | ----------------------------------------------------------- |
| `OWNER` | The participant who opened the app and created the session. |
| `GUEST` | A participant who joined an existing app session.           |

Main assigns the role and provides it to the External App.

An app may use the role to determine participant-specific behavior. However, any permission that affects other participants or shared state must also be enforced by Main where applicable. Do not rely solely on client-side role checks for security.

## 4. Main State

Main provides the current participant information, participant list, and display mode.

A suggested representation inside the External App:

```js
const ROLE = {
  OWNER: 'OWNER',
  GUEST: 'GUEST',
};

const DISPLAY_MODE = {
  NORMAL: 'NORMAL',
  MINIMIZED: 'MINIMIZED',
};

const MAIN_STATE = {
  me: {
    id: '',
    role: '',
  },

  participantList: [],

  displayMode: '',
};
```

### 4.1 ME

Main sends the current participant's information.

```js
{
  cmd: 'ME',
  from: 'current-participant-id',
  data: {
    id: 'current-participant-id',
    role: 'OWNER'
  }
}
```

`from` is the ID of the current participant.

### 4.2 PARTICIPANT_LIST

Main sends the current list of participants in the app session.

```js
{
  cmd: 'PARTICIPANT_LIST',
  from: 'current-participant-id',
  data: [
    {
      id: 'participant-1',
      role: 'OWNER'
    },
    {
      id: 'participant-2',
      role: 'GUEST'
    }
  ]
}
```

`data` is an array of participants.

### 4.3 DISPLAY_MODE

Main informs the External App about its current display mode.

```js
{
  cmd: 'DISPLAY_MODE',
  from: 'current-participant-id',
  data: 'NORMAL'
}
```

Supported values:

| Value       | Description                                      |
| ----------- | ------------------------------------------------ |
| `NORMAL`    | The app is displayed in its normal view.         |
| `MINIMIZED` | The app is displayed as a small floating window. |

When the display mode changes to `MINIMIZED`, the External App must mute all audio output.

The External App continues running while minimized, but its audio must not interfere with the main Free4Talk experience.

When the display mode returns to `NORMAL`, the app may restore its previous audio state.

### 4.4 State updates

Main sends the initial `ME`, `PARTICIPANT_LIST`, and `DISPLAY_MODE` events before sending `READY`.

After initialization, Main also sends the corresponding event whenever any of these values changes.

For example:

- When the current participant's information changes, Main sends `ME`.
- When someone joins or leaves the app session, Main sends `PARTICIPANT_LIST`.
- When the app's display mode changes, Main sends `DISPLAY_MODE`.

External Apps should treat these events as state updates and replace their corresponding local state.

## 5. Application Lifecycle and READY

`READY` is used to notify the other side that an initialization step has completed.

There are two directions.

### 5.1 External App → Main

After the External App has initialized and registered its event listeners, it sends:

```js
{
  cmd: 'READY';
}
```

This tells Main that the External App is ready to receive messages.

**Important:** Register event listeners before sending `READY` so that the app does not miss messages sent by Main.

### 5.2 Main → External App

Main sends:

```js
{
  cmd: 'READY',
  from: 'current-participant-id',
  data: {}
}
```

Main sends its initial state events (`ME`, `PARTICIPANT_LIST`, and `DISPLAY_MODE`) before this notification.

Therefore, when the External App receives Main's `READY`, it can use the initialized `MAIN_STATE` to perform role-specific initialization.

`from` is the ID of the current participant.

The `data` field is reserved for additional information and should not be assumed to contain any specific fields unless they are documented separately.

## 6. Participant-to-Participant Messaging

External Apps can exchange application-specific data between participants through Main.

The External App sends a `MESSAGE` command to Main. Main routes the message to the intended recipient or recipients.

### 6.1 Sending a message

```js
{
  cmd: 'MESSAGE',
  protocol: 'TCP',
  to: 'participant-id',
  data: {
    type: 'UPDATE',
    value: 123
  }
}
```

Supported fields:

| Field      | Description                                                 |
| ---------- | ----------------------------------------------------------- |
| `cmd`      | Always `MESSAGE`.                                           |
| `protocol` | `TCP` or `UDP`.                                             |
| `to`       | Recipient participant ID or multiple IDs separated by `\|`. |
| `data`     | Application-defined payload.                                |

The `to` field may contain a single participant ID or multiple participant IDs.

Example:

```js
{
  cmd: 'MESSAGE',
  protocol: 'TCP',
  to: 'participant-1|participant-2',
  data: {
    type: 'CHAT',
    text: 'Hello!'
  }
}
```

When using the pipe-separated format, participant IDs must not contain the `|` character.

### 6.2 Receiving a message

Main forwards the message to the recipient:

```js
{
  cmd: 'MESSAGE',
  from: 'sender-participant-id',
  data: {
    type: 'UPDATE',
    value: 123
  }
}
```

`from` is assigned by Main and identifies the actual sender.

External Apps should use this field to identify the participant who sent the message. Do not trust a sender ID supplied inside the application payload.

### 6.3 TCP vs UDP

Free4Talk supports two messaging protocols.

| Protocol | Delivery                                                  | Performance       | Recommended use                                            |
| -------- | --------------------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| `TCP`    | Reliable and ordered while the connection remains active. | Generally slower. | Data that must be reliably delivered.                      |
| `UDP`    | Best-effort; packets may be lost or not received.         | Generally faster. | Real-time data where occasional packet loss is acceptable. |

**TCP**

Use TCP when the message must be reliably delivered and received in order, subject to the connection remaining available.

Examples:

- Game actions.
- Important state changes.
- Chat messages.
- Commands that should not be lost.

**UDP**

Use UDP when low latency is more important than guaranteed delivery.

Examples:

- Synchronizing video playback time.
- Real-time position updates.
- Frequent animation or game-state updates.
- Other real-time synchronization data.

For example, when synchronizing video playback between participants, an app can periodically send the current playback time through UDP. If one update is lost, a later update can correct the receiver's playback position.

Do not use UDP for important state changes that cannot be recovered from subsequent updates.

## 7. Profile Rendering

External Apps can display Free4Talk participant names and avatars using a dedicated Free4Talk iframe.

This allows apps to render participant profile information without directly accessing Free4Talk's internal data or storage.

### 7.1 Profile iframe URL

```text
https://www.free4talk.com/external-app-client.html
```

Required query parameters:

| Parameter | Values           | Description                            |
| --------- | ---------------- | -------------------------------------- |
| `type`    | `name`, `avatar` | Selects the profile element to render. |
| `id`      | Participant ID   | Identifies the participant.            |

Example:

```html
<iframe
  src="https://www.free4talk.com/external-app-client.html?type=name&id=participant-id"
  sandbox="allow-scripts allow-same-origin"
  style="border: none; background: transparent;"
></iframe>
```

### 7.2 Rendering a participant name

```html
<iframe
  src="https://www.free4talk.com/external-app-client.html?type=name&id=participant-id"
  sandbox="allow-scripts allow-same-origin"
  style="border: none; background: transparent;"
></iframe>
```

### 7.3 Rendering a participant avatar

```html
<iframe
  src="https://www.free4talk.com/external-app-client.html?type=avatar&id=participant-id"
  sandbox="allow-scripts allow-same-origin"
  style="border: none; background: transparent;"
></iframe>
```

### 7.4 Custom styles

Developers can customize the rendered profile element through optional URL query parameters.

The following parameters are supported.

**Font**

- `fontFamily`
- `fontSize`
- `fontWeight`
- `fontStyle`
- `lineHeight`
- `letterSpacing`

**Text**

- `color`
- `textAlign`
- `textDecoration`
- `textDecorationColor`
- `textDecorationStyle`
- `textDecorationThickness`
- `textUnderlineOffset`
- `textTransform`
- `textShadow`
- `whiteSpace`
- `wordBreak`
- `overflowWrap`
- `textOverflow`

**Layout**

- `width`
- `height`
- `minWidth`
- `minHeight`
- `maxWidth`
- `maxHeight`
- `overflow`

Example:

```text
https://www.free4talk.com/external-app-client.html?type=name&id=participant-id&fontSize=14px&fontWeight=bold&color=%23ffffff
```

These style parameters customize the element rendered inside the profile iframe. They do not control the outer iframe itself.

Developers can independently customize the outer iframe using normal HTML and CSS.

Only the supported style properties should be passed. Do not assume arbitrary CSS properties or CSS declarations are accepted.

### 7.5 Security and usage

- Only render participant IDs available to the current app session.
- Do not use this iframe to access private participant information.
- Do not assume the profile iframe exposes its internal DOM or localStorage to the External App.
- Keep the outer iframe's dimensions and layout under the External App's control.

## 8. Complete Integration Example

The following example illustrates the main communication flow.

```js
const ROLE = {
  OWNER: 'OWNER',
  GUEST: 'GUEST',
};

const DISPLAY_MODE = {
  NORMAL: 'NORMAL',
  MINIMIZED: 'MINIMIZED',
};

const MAIN_STATE = {
  me: {
    id: '',
    role: '',
  },
  participantList: [],
  displayMode: '',
};

// Register listeners before notifying Main that the app is ready.

window.addEventListener('free4talk:me', event => {
  const { data: me } = event.detail;

  MAIN_STATE.me = me;
});

window.addEventListener('free4talk:participant-list', event => {
  const { data: participantList } = event.detail;

  MAIN_STATE.participantList = participantList;
});

window.addEventListener('free4talk:display-mode', event => {
  const { data: displayMode } = event.detail;

  MAIN_STATE.displayMode = displayMode;

  if (displayMode === DISPLAY_MODE.MINIMIZED) {
    // Mute all audio output from the External App.
    muteAllAudio();
  }

  if (displayMode === DISPLAY_MODE.NORMAL) {
    // Restore the app's previous audio state.
    restoreAudioState();
  }
});

window.addEventListener('free4talk:message', event => {
  const { from, data } = event.detail;

  console.log('Message from:', from);
  console.log('Message data:', data);
});

window.addEventListener('free4talk:ready', event => {
  const { from, data } = event.detail;

  console.log('Main is ready for participant:', from);

  const { me } = MAIN_STATE;

  if (me.role === ROLE.OWNER) {
    // Initialize the app as the session owner.
  }

  if (me.role === ROLE.GUEST) {
    // Join the existing app session.
  }
});

// Notify Main after initialization and listener registration.
free4Talk.sendReady();
```

The example uses `free4Talk` as an illustrative SDK instance. Developers implementing the protocol directly can send and receive the corresponding `postMessage` commands instead.

## 9. Security Requirements

External Apps must follow these requirements:

1. Validate the origin and source of every incoming `postMessage`.
2. Always use an explicit target origin.
3. Validate incoming command names and payload structures.
4. Treat all participant-provided message data as untrusted input.
5. Do not trust sender IDs supplied inside application payloads; use the `from` field provided by Main.
6. Do not expose authentication tokens, private user information, or internal Free4Talk data.
7. Do not assume that a participant's client-side role check is sufficient to authorize sensitive operations.
8. Handle missing, malformed, or unexpected messages without crashing the app.

## 10. Protocol Summary

### Commands

| Command            | Direction           | Purpose                                                   |
| ------------------ | ------------------- | --------------------------------------------------------- |
| `ME`               | Main → External App | Provides the current participant's information.           |
| `PARTICIPANT_LIST` | Main → External App | Provides the current participant list.                    |
| `DISPLAY_MODE`     | Main → External App | Provides the current display mode.                        |
| `READY`            | Both directions     | Notifies the other side that initialization is complete.  |
| `MESSAGE`          | Both directions     | Sends application data between participants through Main. |

### Important behavior

- Main sends the initial `ME`, `PARTICIPANT_LIST`, and `DISPLAY_MODE` events before its `READY` event.
- Main sends the corresponding state event again whenever that state changes.
- The `from` field identifies the participant who sent the message.
- `OWNER` is the participant who created the app session.
- `GUEST` is a participant who joined an existing session.
- `MINIMIZED` requires the External App to mute all audio output.
- TCP is for reliable, ordered delivery while connected.
- UDP is for low-latency, best-effort delivery where packet loss is acceptable.
- Profile rendering is provided through the dedicated Free4Talk profile iframe.
