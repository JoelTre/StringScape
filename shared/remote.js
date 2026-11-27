export const TURN_BROKER_URL = 'https://remoteconnect.joel-tregurtha.workers.dev';
const fallback = [{ urls: 'stun:stun.l.google.com:19302' }];
export async function connectRoom(code, passcode, onStage = () => {}) {
  let iceServers = fallback, turnUnavailable = true;
  onStage('Getting network settings…');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(TURN_BROKER_URL, { signal: AbortSignal.timeout(3500) });
      if (!response.ok) throw new Error(`TURN broker: ${response.status}`);
      const body = await response.json();
      const servers = Array.isArray(body) ? body : body.iceServers;
      if (!Array.isArray(servers) || !servers.length || body.turnAvailable === false || !servers.some(server => (Array.isArray(server.urls) ? server.urls : [server.urls]).some(url => typeof url === 'string' && /^turns?:/i.test(url)))) throw new Error('TURN unavailable');
      iceServers = servers; turnUnavailable = false; break;
    } catch (error) { console.warn('Could not obtain relay settings:', error); }
  }
  onStage('Loading connection services…');
  const { joinRoom, setRelayConnectivity } = await import('https://esm.run/trystero@0.27.0');
  onStage('Finding the other device and establishing a secure connection…');
  const room = joinRoom({ appId: 'stringscape-remote-v1', password: passcode, maxUsers: 2, rtcConfig: { iceServers } }, code);
  try {
    const chat = room.makeAction('chat');
    const screen = room.makeAction('screen');
    return {
      room, turnUnavailable, setRelayConnectivity,
      sendChat: (...args) => chat.send(...args),
      onChat: (...args) => chat.onMessage(...args),
      sendScreen: (...args) => screen.send(...args),
      onScreen: (...args) => screen.onMessage(...args)
    };
  } catch (error) {
    await room.leave();
    throw error;
  }
}
export function throttle(fn, delay = 50) {
  let timer = null, latest;
  return (...args) => { latest = args; if (!timer) timer = setTimeout(() => { timer = null; fn(...latest); }, delay); };
}
