const manifestName = 'ld1-workspace.json';
const revisionFile = /^ld1-r-[0-9a-f-]{36}[.]json$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const maxFileSize = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function random(size) {
  return crypto.getRandomValues(new Uint8Array(size));
}

function encode(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(text, length) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid base64url');
  const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
  if ((length !== undefined && bytes.length !== length) || encode(bytes) !== text) {
    throw new Error('Invalid binary encoding');
  }
  return bytes;
}

async function uniqueKey(raw, salt, name) {
  const key = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('LifeDiary v1 ' + name) },
    key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

function envelopeParams(name, iv) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode('LifeDiary v1 ' + name) };
}

async function seal(name, raw, payload, extra = {}) {
  const salt = random(32);
  const iv = random(12);
  const key = await uniqueKey(raw, salt, name);
  const encrypted = await crypto.subtle.encrypt(envelopeParams(name, iv), key, encoder.encode(JSON.stringify(payload)));
  return JSON.stringify({ v: 1, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(encrypted)), ...extra });
}

function parseEnvelope(text) {
  if (typeof text !== 'string' || text.length > maxFileSize) throw new Error('Invalid packet size');
  const envelope = JSON.parse(text);
  if (envelope?.v !== 1) throw new Error('Invalid packet version');
  return envelope;
}

async function unseal(name, raw, envelope) {
  const key = await uniqueKey(raw, decode(envelope.salt, 32), name);
  const decrypted = await crypto.subtle.decrypt(
    envelopeParams(name, decode(envelope.iv, 12)), key, decode(envelope.data),
  );
  return JSON.parse(decoder.decode(decrypted));
}

function recoveryBytes(key) {
  try {
    if (typeof key === 'string') {
      const clean = key.trim();
      if (clean.startsWith('LD1-')) return decode(clean.slice(4), 32);
    }
  } catch { /* Report a single format error. */ }
  throw new Error('Неверный формат ключа восстановления.');
}

async function pairingCode(code) {
  try {
    const match = /^LP1-([A-Za-z0-9_-]{43})[.]([A-Za-z0-9_-]{87})$/.exec(code.trim());
    if (!match) throw new Error('Invalid pairing code');
    const secret = decode(match[1], 32);
    const peer = await crypto.subtle.importKey(
      'raw', decode(match[2], 65), { name: 'ECDH', namedCurve: 'P-256' }, false, [],
    );
    const locator = await crypto.subtle.digest('SHA-256', encoder.encode('LifeDiary pair ' + code.trim()));
    return { secret, peer, name: 'ld1-p-' + encode(new Uint8Array(locator)) + '.json' };
  } catch {
    throw new Error('Неверный код подключения.');
  }
}

function pairKeys() {
  return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
}

async function pairMaterial(privateKey, publicKey, secret) {
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
  const material = new Uint8Array(shared.length + secret.length);
  material.set(shared);
  material.set(secret, shared.length);
  return material;
}

export function createSync(store, native) {
  let queue = Promise.resolve();
  function serialize(operation) {
    const result = queue.then(() => {
      if (globalThis.navigator?.locks) return navigator.locks.request('life-diary-sync', operation);
      return operation();
    });
    queue = result.catch(() => {});
    return result;
  }

  async function call(op, args, failure) {
    try { return await native(op, args); }
    catch { throw new Error(failure); }
  }

  const connected = () => call('disk.status', {}, 'Не удалось проверить подключение к Яндекс Диску.');
  const getVault = key => call('vault.get', { key }, 'Не удалось прочитать защищённое хранилище устройства.');
  const setVault = (key, value) =>
    call('vault.set', { key, value }, 'Не удалось обновить защищённое хранилище устройства.');
  const listFiles = () => call('disk.list', {}, 'Не удалось получить список файлов Яндекс Диска.');
  const readFile = name => call('disk.read', { name }, 'Не удалось прочитать файл с Яндекс Диска.');

  async function requireDisk() {
    if (!await connected()) throw new Error('Сначала подключите Яндекс Диск.');
  }

  async function immutableWrite(name, text) {
    if (text.length > maxFileSize) throw new Error('Файл синхронизации превышает допустимый размер.');
    try {
      if (await native('disk.write', { name, text })) return;
    } catch { /* A successful upload can lose its response. */ }
    if ((await listFiles()).includes(name) && await readFile(name) === text) return;
    throw new Error('Не удалось сохранить файл на Яндекс Диске.');
  }

  async function readManifest(raw) {
    const text = await readFile(manifestName);
    try {
      const manifest = await unseal(manifestName, raw, parseEnvelope(text));
      if (manifest.v !== 1 || typeof manifest.workspace !== 'string' || !uuid.test(manifest.workspace)) {
        throw new Error('Invalid workspace');
      }
      return manifest.workspace;
    } catch {
      throw new Error('Ключ не подходит или файл хранилища повреждён.');
    }
  }

  function checkWorkspace(state, workspace) {
    if (state.workspace && state.workspace !== workspace) {
      throw new Error('Этот профиль уже привязан к другому хранилищу.');
    }
  }

  async function bind(recovery, expected) {
    const state = await store.readSyncState();
    const workspace = await readManifest(recoveryBytes(recovery));
    checkWorkspace(state, workspace);
    if (expected && expected !== workspace) throw new Error('Подтверждение относится к другому хранилищу.');
    await setVault('recovery', recovery.trim());
    await store.writeSyncState({ enabled: true, workspace });
    return true;
  }

  return {
    async status() {
      const [hasToken, state, pending] = await Promise.all([
        connected(), store.readSyncState(), getVault('pendingPair'),
      ]);
      return { connected: Boolean(hasToken), enabled: state.enabled, pairPending: Boolean(pending) };
    },
    async authorize(clientId) {
      const clean = typeof clientId === 'string' ? clientId.trim() : '';
      if (!/^[A-Za-z0-9]{32}$/.test(clean)) throw new Error('Введите OAuth Client ID из 32 букв и цифр.');
      return call('disk.authorize', { clientId: clean }, 'Не удалось открыть авторизацию Яндекса.');
    },
    connect: token => serialize(async () => {
      const clean = typeof token === 'string' ? token.trim() : '';
      if (!clean) throw new Error('Введите OAuth-токен Яндекс Диска.');
      return call('disk.connect', { token: clean }, 'Не удалось подключить Яндекс Диск. Проверьте токен и доступ к сети.');
    }),
    enable: () => serialize(async () => {
      await requireDisk();
      const files = await listFiles();
      const state = await store.readSyncState();
      let recovery = await getVault('recovery');
      if (files.includes(manifestName)) {
        if (!recovery) throw new Error('На Диске есть хранилище. Используйте ключ или подключите устройство по коду.');
        return bind(recovery);
      }
      if (state.workspace || files.some(name => revisionFile.test(name))) {
        throw new Error('На Диске отсутствует файл привязки хранилища.');
      }
      recovery ??= 'LD1-' + encode(random(32));
      const raw = recoveryBytes(recovery);
      const workspace = crypto.randomUUID();
      const text = await seal(manifestName, raw, { v: 1, workspace });
      await setVault('recovery', recovery);
      await immutableWrite(manifestName, text);
      await store.writeSyncState({ enabled: true, workspace });
      return true;
    }),
    restore: recovery => serialize(async () => {
      await requireDisk();
      if (!(await listFiles()).includes(manifestName)) {
        throw new Error('На Диске отсутствует хранилище для восстановления.');
      }
      return bind(recovery);
    }),
    async recoveryKey() {
      return (await store.readSyncState()).workspace ? getVault('recovery') : null;
    },
    beginPair: () => serialize(async () => {
      await requireDisk();
      if (!(await listFiles()).includes(manifestName)) {
        throw new Error('На Диске отсутствует хранилище для подключения.');
      }
      const keys = await pairKeys();
      const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
      const code = 'LP1-' + encode(random(32)) + '.' + encode(publicKey);
      const privateKey = await crypto.subtle.exportKey('jwk', keys.privateKey);
      await setVault('pendingPair', JSON.stringify({ code, privateKey }));
      return code;
    }),
    confirmPair: code => serialize(async () => {
      await requireDisk();
      const state = await store.readSyncState();
      if (!state.workspace) throw new Error('На этом устройстве синхронизация ещё не настроена.');
      const recovery = await getVault('recovery');
      if (!recovery) throw new Error('На устройстве отсутствует ключ восстановления.');
      const workspace = await readManifest(recoveryBytes(recovery));
      checkWorkspace(state, workspace);
      const { name, peer, secret } = await pairingCode(code);
      if ((await listFiles()).includes(name)) return true;
      const keys = await pairKeys();
      const sender = encode(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
      const raw = await pairMaterial(keys.privateKey, peer, secret);
      const text = await seal(name, raw, { recovery, workspace }, { sender });
      await immutableWrite(name, text);
      return true;
    }),
    finishPair: () => serialize(async () => {
      await requireDisk();
      const pendingText = await getVault('pendingPair');
      if (!pendingText) throw new Error('Сначала создайте код подключения на этом устройстве.');
      const pending = JSON.parse(pendingText);
      const { name, secret } = await pairingCode(pending.code);
      if (!(await listFiles()).includes(name)) return false;
      const text = await readFile(name);
      let confirmation;
      try {
        const envelope = parseEnvelope(text);
        const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
        const sender = await crypto.subtle.importKey('raw', decode(envelope.sender, 65), algorithm, false, []);
        const privateKey = await crypto.subtle.importKey('jwk', pending.privateKey, algorithm, false, ['deriveBits']);
        const raw = await pairMaterial(privateKey, sender, secret);
        confirmation = await unseal(name, raw, envelope);
        if (typeof confirmation?.workspace !== 'string' || !uuid.test(confirmation.workspace)) {
          throw new Error('Invalid confirmation');
        }
      } catch {
        throw new Error('Не удалось проверить подтверждение подключения. Создайте новый код.');
      }
      await bind(confirmation.recovery, confirmation.workspace);
      await setVault('pendingPair', null);
      return true;
    }),
    disconnect: () => serialize(async () => {
      const state = await store.readSyncState();
      await store.writeSyncState({ ...state, enabled: false });
      await setVault('pendingPair', null);
      return call('disk.disconnect', {}, 'Не удалось удалить токен Яндекс Диска с устройства.');
    }),
    run: () => serialize(async () => {
      const result = { uploaded: 0, downloaded: 0 };
      const state = await store.readSyncState();
      if (!state.enabled) return result;
      await requireDisk();
      const recovery = await getVault('recovery');
      if (!recovery) throw new Error('На устройстве отсутствует ключ восстановления.');
      const raw = recoveryBytes(recovery);
      const files = new Set(await listFiles());
      if (!files.has(manifestName)) throw new Error('На Диске отсутствует файл привязки хранилища.');
      const workspace = await readManifest(raw);
      checkWorkspace(state, workspace);

      const received = new Set(await store.received());
      let failed = false;
      for (const name of files) {
        if (!revisionFile.test(name) || received.has(name)) continue;
        try {
          const text = await readFile(name);
          const packet = await unseal(name, raw, parseEnvelope(text));
          if (packet.v !== 1 || packet.workspace !== workspace) throw new Error('Invalid packet workspace');
          await store.importPacket(name, packet.revisions);
          result.downloaded++;
        } catch {
          failed = true;
        }
      }

      while (true) {
        const { staged, revisions } = await store.nextUpload();
        let packet = staged;
        if (!packet) {
          if (revisions.length === 0) break;
          const name = 'ld1-r-' + crypto.randomUUID() + '.json';
          const text = await seal(name, raw, { v: 1, workspace, revisions });
          packet = await store.stageUpload({ name, text, revisions: revisions.map(revision => revision.revision) });
        }
        if (files.has(packet.name)) {
          if (await readFile(packet.name) !== packet.text) throw new Error('Файл выгрузки на Диске изменился.');
        } else {
          await immutableWrite(packet.name, packet.text);
        }
        await store.finishUpload(packet.name);
        result.uploaded++;
      }
      if (failed) throw new Error('Не удалось прочитать или проверить часть файлов синхронизации.');
      return result;
    }),
  };
}
