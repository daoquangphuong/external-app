const ROLE = {
  OWNER: 'OWNER', // The user who opened the app and created the session.
  GUEST: 'GUEST', // The user who joined an existing app session.
};

const DISPLAY_MODE = {
  NORMAL: 'NORMAL', // Display the app in its normal view.
  MINIMIZED: 'MINIMIZED', // Display the app in a small floating window. (NOTE in this mode , you should mute your app's sound)
};

const MAIN_STATE = {
  me: { id: '', role: '' }, // { id: String, role: 'OWNER' | 'GUEST' }
  participantList: [], // Array<{ id: String, role: 'OWNER' | 'GUEST' }>
  displayMode: '', // 'NORMAL' | 'MINIMIZED'
};

// initial Free4Talk object
const free4Talk = window.Free4Talk();

// ========================
// handler free4talk event;

window.addEventListener('free4talk:me', event => {
  const { from, data: me } = event.detail;
  console.info('FROM', from, 'me', me);
  MAIN_STATE.me.id = me.id;
  MAIN_STATE.me.role = me.role;
  // render to UI;
  document.querySelector('#me').textContent = JSON.stringify(MAIN_STATE.me);
});

window.addEventListener('free4talk:participant-list', event => {
  const { from, data: participantList } = event.detail;
  console.info('FROM', from, 'participantList', participantList);
  MAIN_STATE.participantList = participantList;
  // render to UI;
  document.querySelector('#participantList').textContent = JSON.stringify(
    MAIN_STATE.participantList
  );
});

window.addEventListener('free4talk:display-mode', event => {
  const { from, data: displayMode } = event.detail;
  console.info('FROM', from, 'displayMode', displayMode);
  MAIN_STATE.displayMode = displayMode;
  switch (displayMode) {
    case DISPLAY_MODE.MINIMIZED: {
      // should mute the sound of app
      break;
    }
    case DISPLAY_MODE.NORMAL: {
      // unmute the sound of app.
      break;
    }
    default: {
      break;
    }
  }
  // render to UI;
  document.querySelector('#displayMode').textContent = JSON.stringify(
    MAIN_STATE.displayMode
  );
});

window.addEventListener('free4talk:message', event => {
  const { from, data: message } = event.detail;
  console.info('FROM', from, 'message', message);
  document.querySelector(
    '#receivedMessages'
  ).textContent += `[${from}]: ${message}\n`;
});

window.addEventListener('free4talk:ready', event => {
  const { from, data } = event.detail;
  console.info('FROM', from, 'ready', data);
  const { me } = MAIN_STATE;

  if (me.role === ROLE.OWNER) {
    // handler app event for Owner
  }

  if (me.role === ROLE.GUEST) {
    // handler app event for Guest
  }
});

// ========================
// after all setup event listener, send ready to free4talk
free4Talk.sendReady();

// ========================
// Set up button event

const setError = msg => {
  document.querySelector('#send-error').textContent = msg;
};

const setSuccess = msg => {
  document.querySelector('#send-success').textContent = msg;
};

const handleSendMessage = type => {
  setError('');
  setSuccess('');
  const to = document.querySelector('#to').value;
  const message = document.querySelector('#message').value;
  if (!to) {
    setError('Error: To is required');
    return;
  }
  if (!message) {
    setError('Error: Message is required');
    return;
  }
  if (type === 'tcp') {
    free4Talk.sendTcpMessage(to, message);
  }
  if (type === 'udp') {
    free4Talk.sendUdpMessage(to, message);
  }
  setSuccess('Successful');
};

document.querySelector('#send-tcp').addEventListener('click', () => {
  handleSendMessage('tcp');
});

document.querySelector('#send-udp').addEventListener('click', () => {
  handleSendMessage('udp');
});

document.querySelector('#render-name').addEventListener('click', () => {
  document.querySelector('#name').textContent = '';
  const id = document.querySelector('#id').value;
  const clientIframe = free4Talk.createClientIframe('name', id, {
    fontSize: '30px',
    color: 'blue',
  });
  document.querySelector('#name').append(clientIframe);
});

document.querySelector('#render-avatar').addEventListener('click', () => {
  document.querySelector('#avatar').textContent = '';
  const id = document.querySelector('#id').value;
  const clientIframe = free4Talk.createClientIframe('avatar', id, {
    width: '96px',
    height: '96px',
  });
  document.querySelector('#name').append(clientIframe);
});
