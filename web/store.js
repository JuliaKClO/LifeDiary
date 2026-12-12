const DATABASE = 'life-diary';
const MAX_PACKET_BYTES = 5 * 1024 * 1024;
const MAX_REVISION_BYTES = MAX_PACKET_BYTES - 256;
const encoder = new TextEncoder();
const safeKind = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const dataStores = ['records', 'revisions', 'outbox', 'sync'];

function request(operation) {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}

async function transaction(db, names, mode, action) {
  const tx = db.transaction(names, mode);
  const completed = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('Сохранение отменено.'));
  });
  completed.catch(() => {});
  const stores = Object.fromEntries(names.map(name => [name, tx.objectStore(name)]));
  try {
    const result = await action(stores);
    await completed;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* The transaction already ended. */ }
    await completed.catch(() => {});
    throw error;
  }
}

function validIdentity(kind, id) {
  return typeof kind === 'string' && safeKind.test(kind)
    && typeof id === 'string' && id.length > 0 && id.length <= 2048;
}

function isRecord(value, id) {
  return value !== null && typeof value === 'object'
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.hasOwn(value, 'id') && value.id === id;
}

function copyValue(value, id) {
  if (value === null) return null;
  if (!isRecord(value, id)) throw new Error('Запись должна содержать свой идентификатор.');
  const json = JSON.stringify(value, (key, item) => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean'
        || Number.isFinite(item) || Array.isArray(item)) return item;
    if (item && Object.getPrototypeOf(item) === Object.prototype) return item;
    throw new Error('Запись содержит неподдерживаемые данные.');
  });
  const result = JSON.parse(json);
  if (!isRecord(result, id)) throw new Error('Запись должна содержать свой идентификатор.');
  return result;
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function compareHeads(a, b) {
  if ((a.value === null) !== (b.value === null)) return a.value === null ? 1 : -1;
  return a.revision < b.revision ? -1 : a.revision === b.revision ? 0 : 1;
}

function uniqueHeads(heads) {
  const variants = new Map();
  for (const head of heads) {
    const key = canonical(head.value);
    if (!variants.has(key)) variants.set(key, head);
  }
  return [...variants.values()];
}

function validRevision(revision) {
  return revision && validIdentity(revision.kind, revision.id)
    && typeof revision.revision === 'string' && uuid.test(revision.revision)
    && typeof revision.device === 'string' && uuid.test(revision.device)
    && Number.isSafeInteger(revision.at) && revision.at >= 0
    && (revision.value === null || isRecord(revision.value, revision.id))
    && Array.isArray(revision.parents)
    && new Set(revision.parents).size === revision.parents.length
    && revision.parents.every(parent => typeof parent === 'string' && uuid.test(parent)
      && parent !== revision.revision);
}

async function loadRecord(stores, kind, id) {
  return await request(stores.records.get([kind, id])) ?? { kind, id, heads: [] };
}

async function applyRevision(stores, record, revision) {
  const current = await request(stores.revisions.get(revision.revision));
  if (current && (current.kind !== record.kind || current.id !== record.id
      || (current.data && canonical(current.data) !== canonical(revision)))) {
    throw new Error('Ревизия несовместима с сохранённой историей.');
  }
  if (current?.data) return;

  for (const parent of revision.parents) {
    const saved = await request(stores.revisions.get(parent));
    if (saved && (saved.kind !== record.kind || saved.id !== record.id)) {
      throw new Error('Ревизии относятся к разным записям.');
    }
    stores.revisions.put({
      revision: parent, kind: record.kind, id: record.id, data: saved?.data, superseded: true,
    });
  }

  const superseded = current?.superseded ?? false;
  stores.revisions.put({
    revision: revision.revision, kind: record.kind, id: record.id, data: revision, superseded,
  });
  const parents = new Set(revision.parents);
  record.heads = record.heads.filter(head => !parents.has(head.revision));
  if (!superseded) record.heads.push(revision);
  record.heads.sort(compareHeads);
  stores.records.put(record);
}

function collectOutbox(outbox) {
  return new Promise((resolve, reject) => {
    const batch = [];
    let bytes = 0;
    const operation = outbox.openCursor();
    operation.onerror = () => reject(operation.error);
    operation.onsuccess = () => {
      const cursor = operation.result;
      if (!cursor || bytes + cursor.value.bytes + 1 > MAX_REVISION_BYTES) {
        resolve(batch);
        return;
      }
      batch.push(cursor.value.data);
      bytes += cursor.value.bytes + 1;
      cursor.continue();
    };
  });
}

export async function openStore() {
  const operation = indexedDB.open(DATABASE, 1);
  operation.onupgradeneeded = () => {
    const db = operation.result;
    db.createObjectStore('records', { keyPath: ['kind', 'id'] });
    db.createObjectStore('revisions', { keyPath: 'revision' });
    db.createObjectStore('outbox', { keyPath: 'revision' });
    db.createObjectStore('sync');
    db.createObjectStore('received');
  };
  const db = await request(operation);
  const device = await transaction(db, ['sync'], 'readwrite', async ({ sync }) => {
    const existing = await request(sync.get('device'));
    if (existing) return existing;
    const created = crypto.randomUUID();
    sync.put(created, 'device');
    return created;
  });
  const records = new Map();
  let channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(DATABASE) : null;
  let pending = Promise.resolve();

  function close() {
    channel?.close();
    channel = null;
    db.close();
  }

  function serialize(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  function update(changed) {
    for (const record of changed) {
      if (!records.has(record.kind)) records.set(record.kind, new Map());
      records.get(record.kind).set(record.id, record);
    }
  }

  async function refresh() {
    update(await transaction(db, ['records'], 'readonly', ({ records }) => request(records.getAll())));
  }

  if (channel) {
    channel.onmessage = () => { serialize(refresh).catch(() => {}); };
  }
  db.onversionchange = close;
  await serialize(refresh);

  async function save(changes, resolve) {
    if (!Array.isArray(changes)) throw new Error('Ожидается список изменений.');
    const identities = new Set();
    const validated = changes.map(change => {
      if (!change || !validIdentity(change.kind, change.id)) throw new Error('Неверный идентификатор записи.');
      const { kind, id, value } = change;
      const identity = JSON.stringify([kind, id]);
      if (identities.has(identity)) throw new Error('В одном сохранении запись указана дважды.');
      identities.add(identity);
      // Only replace revisions already visible when the edit or choice was made.
      const knownHeads = records.get(kind)?.get(id)?.heads.map(head => head.revision) ?? [];
      return { kind, id, value: copyValue(value, id), knownHeads };
    });
    return serialize(async () => {
      const changed = await transaction(db, dataStores, 'readwrite', async stores => {
        const updated = [];
        for (const { kind, id, value, knownHeads } of validated) {
          const record = await loadRecord(stores, kind, id);
          const heads = record.heads.map(head => head.revision);
          const variants = uniqueHeads(record.heads);
          if (knownHeads.length !== heads.length || heads.some((head, index) => knownHeads[index] !== head)) {
            throw new Error('Запись уже обновилась. Проверьте её и попробуйте снова.');
          }
          if (resolve && variants.length < 2) {
            throw new Error('У записи больше нет конфликта.');
          }
          if (!resolve && variants.length > 1) {
            throw new Error('Сначала разрешите конфликт этой записи.');
          }
          if (!resolve && (value === null ? !record.heads.length || variants[0]?.value === null
            : variants.length === 1 && canonical(variants[0].value) === canonical(value))) continue;

          const revision = { kind, id, value, at: Date.now(), device, revision: crypto.randomUUID(), parents: heads };
          const bytes = encoder.encode(JSON.stringify(revision)).byteLength;
          if (bytes >= MAX_REVISION_BYTES) throw new Error('Запись слишком велика для синхронизации.');
          await applyRevision(stores, record, revision);
          stores.outbox.add({ revision: revision.revision, bytes, data: revision });
          updated.push(record);
        }
        return updated;
      });
      update(changed);
      if (changed.length) channel?.postMessage(null);
    });
  }

  return {
    all(kind) {
      const values = [];
      for (const record of records.get(kind)?.values() ?? []) {
        const value = record.heads[0]?.value;
        if (value != null) values.push(structuredClone(value));
      }
      return values;
    },
    get(kind, id) {
      return structuredClone(records.get(kind)?.get(id)?.heads[0]?.value ?? null);
    },
    commit: changes => save(changes, false),
    resolve: (kind, id, value) => save([{ kind, id, value }], true),
    conflicts() {
      const conflicts = [];
      for (const [kind, entries] of records) {
        for (const [id, record] of entries) {
          if (record.heads.length < 2) continue;
          const variants = uniqueHeads(record.heads);
          if (variants.length > 1) {
            conflicts.push({ kind, id, variants: structuredClone(variants) });
          }
        }
      }
      return conflicts;
    },
    close,
    readSyncState: () => transaction(db, ['sync'], 'readonly', async ({ sync }) =>
      await request(sync.get('state')) ?? { enabled: false, workspace: null }),
    writeSyncState: state => transaction(db, ['sync'], 'readwrite', async ({ sync }) => {
      const current = await request(sync.get('state'));
      if (current?.workspace && current.workspace !== state.workspace) {
        throw new Error('Этот профиль уже привязан к другому хранилищу.');
      }
      sync.put(state, 'state');
    }),
    received: () => transaction(db, ['received'], 'readonly', ({ received }) => request(received.getAllKeys())),
    importPacket: (name, revisions) => serialize(async () => {
      if (!Array.isArray(revisions) || revisions.length === 0 || !revisions.every(validRevision)) {
        throw new Error('Файл синхронизации содержит неверные ревизии.');
      }
      const changed = await transaction(db, ['records', 'revisions', 'received'], 'readwrite', async stores => {
        if (await request(stores.received.getKey(name))) return [];
        const updated = new Map();
        for (const revision of revisions) {
          const { kind, id } = revision;
          const identity = JSON.stringify([kind, id]);
          const record = updated.get(identity) ?? await loadRecord(stores, kind, id);
          await applyRevision(stores, record, revision);
          updated.set(identity, record);
        }
        stores.received.add(true, name);
        return [...updated.values()];
      });
      update(changed);
      if (changed.length) channel?.postMessage(null);
    }),
    nextUpload: () => transaction(db, ['sync', 'outbox'], 'readonly', async ({ sync, outbox }) => {
      const staged = await request(sync.get('upload'));
      if (staged) return { staged };
      return { revisions: await collectOutbox(outbox) };
    }),
    stageUpload: packet => transaction(db, ['sync'], 'readwrite', async ({ sync }) => {
      const existing = await request(sync.get('upload'));
      if (existing) return existing;
      sync.put(packet, 'upload');
      return packet;
    }),
    finishUpload: name => transaction(db, ['sync', 'received', 'outbox'], 'readwrite', async stores => {
      const staged = await request(stores.sync.get('upload'));
      if (staged?.name !== name) return;
      for (const revision of staged.revisions) stores.outbox.delete(revision);
      stores.received.put(true, name);
      stores.sync.delete('upload');
    }),
  };
}
