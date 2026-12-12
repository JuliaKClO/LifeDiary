import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

async function browserFixture(t) {
  const modulePath = process.env.LIFE_DIARY_PLAYWRIGHT;
  const playwright = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright').catch(error => {
    if (modulePath || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    return null;
  });
  if (!playwright) {
    t.skip('Playwright unavailable (set LIFE_DIARY_PLAYWRIGHT to a local Playwright entry point)');
    return null;
  }
  const browser = await playwright.chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const modules = new Set(['/store.js', '/sync.js']);
  const server = createServer(async (req, res) => {
    if (modules.has(req.url)) {
      res.setHeader('content-type', 'text/javascript');
      res.end(await readFile(new URL('../web' + req.url, import.meta.url)));
    } else {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>Life Diary synchronization test</title>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const disks = new Map([
    ['test-disk-a', new Map()],
    ['test-disk-b', new Map()],
  ]);
  const writes = [];

  async function profile() {
    const context = await browser.newContext();
    const page = await context.newPage();
    const vault = new Map();
    const device = {
      page, vault, token: null, loseWriteResponse: false, loseNextList: false,
      unreadableFiles: new Set(), operations: [],
    };
    await page.exposeFunction('testNative', (op, args) => {
      device.operations.push(op);
      if (op === 'vault.get') return vault.get(args.key) ?? null;
      if (op === 'vault.set') {
        if (args.value === null) vault.delete(args.key);
        else vault.set(args.key, args.value);
        return true;
      }
      if (op === 'disk.connect') {
        if (!disks.has(args.token)) throw new Error('Rejected test token ' + args.token);
        device.token = args.token;
        return true;
      }
      if (op === 'disk.status') return Boolean(device.token);
      if (op === 'disk.disconnect') {
        device.token = null;
        return true;
      }
      const disk = disks.get(device.token);
      if (!disk) throw new Error('Fake disk is disconnected');
      if (op === 'disk.list') {
        if (device.loseNextList) {
          device.loseNextList = false;
          throw new Error('Fake disk is offline');
        }
        return [...disk.keys()].reverse();
      }
      if (op === 'disk.read') {
        if (device.unreadableFiles.has(args.name)) throw new Error('Native disk read rejected');
        if (!disk.has(args.name)) throw new Error('File missing');
        return disk.get(args.name);
      }
      if (op === 'disk.write') {
        assert.match(args.name, /^ld1-[A-Za-z0-9_-]{1,140}[.]json$/);
        assert.ok(Buffer.byteLength(args.text) <= 8 * 1024 * 1024);
        writes.push(args.name);
        if (disk.has(args.name)) throw new Error('Cannot overwrite immutable files');
        disk.set(args.name, args.text);
        if (device.loseWriteResponse) {
          device.loseWriteResponse = false;
          device.loseNextList = true;
          throw new Error('Response lost after successful write');
        }
        return true;
      }
      throw new Error('Unexpected operation ' + op);
    });
    await page.goto(url);
    device.reloadStore = () => page.evaluate(async () => {
      window.store?.close();
      const { openStore } = await import('/store.js');
      const { createSync } = await import('/sync.js');
      window.store = await openStore();
      window.sync = createSync(window.store, window.testNative);
    });
    await device.reloadStore();
    return device;
  }

  return { profile, disks, writes };
}

test('IndexedDB and encrypted sync across independent profiles', { timeout: 90000 }, async t => {
  const fixture = await browserFixture(t);
  if (!fixture) return;
  const { profile, disks, writes } = fixture;
  const a = await profile();
  const b = await profile();

  await t.test('offline edits persist and explicit enable gates exchange', async () => {
    await a.page.evaluate(() => store.commit([
      { kind: 'note', id: '2026-12-12', value: { id: '2026-12-12', text: 'Текст вне сети' } },
      { kind: 'event', id: 'taskId_0', value: { id: 'taskId_0', title: 'Выполнение' } },
    ]));
    await a.reloadStore();
    assert.equal(await a.page.evaluate(() => store.get('note', '2026-12-12').text), 'Текст вне сети');
    await assert.rejects(a.page.evaluate(() => sync.enable()), /Сначала подключите Яндекс Диск/);
    await assert.rejects(a.page.evaluate(() => sync.connect('test-invalid-secret')), error =>
      error.message.includes('Не удалось подключить Яндекс Диск') && !error.message.includes('test-invalid-secret'));
    await a.page.evaluate(() => sync.connect('test-disk-a'));
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 0 });
    assert.equal(disks.get('test-disk-a').size, 0);
    await a.page.evaluate(() => sync.enable());
    assert.deepEqual(await a.page.evaluate(() => sync.status()), { connected: true, enabled: true, pairPending: false });
    assert.match(await a.page.evaluate(() => sync.recoveryKey()), /^LD1-[A-Za-z0-9_-]{43}$/);
    assert.equal(disks.get('test-disk-a').size, 1);
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 1, downloaded: 0 });
    assert.equal(disks.get('test-disk-a').size, 2);
    for (const [name, text] of disks.get('test-disk-a')) {
      assert.doesNotMatch(name, /2026-12-12|taskId|note|event/);
      assert.doesNotMatch(text, /Текст вне сети|Выполнение|taskId|2026-12-12/);
      const packet = JSON.parse(text);
      assert.equal(Buffer.from(packet.iv, 'base64url').length, 12);
      assert.equal(Buffer.from(packet.salt, 'base64url').length, 32);
    }
  });

  await t.test('wrong recovery key, key recovery and pairing require explicit binding', async () => {
    const recovery = await a.page.evaluate(() => sync.recoveryKey());
    await b.page.evaluate(() => sync.connect('test-disk-a'));
    await assert.rejects(b.page.evaluate(() => sync.enable()), /Используйте ключ/);
    const wrong = 'LD1-' + Buffer.alloc(32, 1).toString('base64url');
    await assert.rejects(b.page.evaluate(key => sync.restore(key), wrong), /Ключ не подходит/);
    assert.equal(b.vault.has('recovery'), false);
    assert.equal((await b.page.evaluate(() => sync.status())).enabled, false);
    await b.page.evaluate(key => sync.restore(key), recovery);
    assert.deepEqual(await b.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 1 });
    assert.equal(await b.page.evaluate(() => store.all('event').length), 1);

    const paired = await profile();
    await paired.page.evaluate(() => sync.connect('test-disk-a'));
    const code = await paired.page.evaluate(() => sync.beginPair());
    assert.match(code, /^LP1-[A-Za-z0-9_-]{43}[.][A-Za-z0-9_-]{87}$/);
    assert.equal(await paired.page.evaluate(() => sync.finishPair()), false);
    await assert.rejects(a.page.evaluate(() => sync.confirmPair('wrong')), /Неверный код/);
    await a.page.evaluate(code => sync.confirmPair(code), code);
    await a.page.evaluate(code => sync.confirmPair(code), code);
    await paired.reloadStore();
    assert.equal(await paired.page.evaluate(() => sync.finishPair()), true);
    assert.equal(paired.vault.has('pendingPair'), false);
    assert.equal(await paired.page.evaluate(() => sync.recoveryKey()), recovery);
    await paired.page.evaluate(() => sync.run());
    assert.equal(await paired.page.evaluate(() => store.get('note', '2026-12-12').text), 'Текст вне сети');
    const pair = [...disks.get('test-disk-a')].find(([name]) => name.startsWith('ld1-p-'));
    assert.ok(pair);
    assert.equal(pair.some(field => field.includes(recovery) || field.includes(code)), false);
  });

  await t.test('concurrent deletion and edit converge and failed batches roll back', async () => {
    await a.page.evaluate(() => store.commit([
      { kind: 'note', id: '2026-12-12', value: { id: '2026-12-12', text: 'Исправлено' } },
      { kind: 'event', id: 'taskId_0', value: { id: 'taskId_0', title: 'Один факт' } },
    ]));
    await b.page.evaluate(() => store.commit([
      { kind: 'note', id: '2026-12-12', value: null },
      { kind: 'event', id: 'taskId_0', value: { title: 'Один факт', id: 'taskId_0' } },
    ]));
    await a.page.evaluate(() => sync.run());
    await b.page.evaluate(() => sync.run());
    await a.page.evaluate(() => sync.run());
    const conflictA = await a.page.evaluate(() => store.conflicts());
    const conflictB = await b.page.evaluate(() => store.conflicts());
    assert.deepEqual(conflictA, conflictB);
    assert.equal(conflictA.length, 1);
    assert.deepEqual(conflictA[0].variants.map(item => item.value?.text ?? null), ['Исправлено', null]);
    assert.ok(conflictA[0].variants.every(item => Number.isSafeInteger(item.at) && item.device));
    assert.equal(await a.page.evaluate(() => store.all('event').length), 1);
    assert.equal(await b.page.evaluate(() => store.all('event').length), 1);
    await assert.rejects(a.page.evaluate(() => store.commit([
      { kind: 'event', id: 'rollback', value: { id: 'rollback' } },
      { kind: 'note', id: '2026-12-12', value: null },
    ])), /разрешите конфликт/);
    assert.equal(await a.page.evaluate(() => store.get('event', 'rollback')), null);
    await a.reloadStore();
    assert.equal(await a.page.evaluate(() => store.get('event', 'rollback')), null);
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 0 });
    await a.page.evaluate(() => store.resolve('note', '2026-12-12', null));
    await a.page.evaluate(() => sync.run());
    await b.page.evaluate(() => sync.run());
    assert.deepEqual(await b.page.evaluate(() => store.conflicts()), []);
    assert.equal(await b.page.evaluate(() => store.get('note', '2026-12-12')), null);

    const late = await profile();
    await late.page.evaluate(async key => {
      await sync.connect('test-disk-a');
      await sync.restore(key);
      await sync.run();
    }, await a.page.evaluate(() => sync.recoveryKey()));
    assert.deepEqual(await late.page.evaluate(() => store.conflicts()), []);
    assert.equal(await late.page.evaluate(() => store.get('note', '2026-12-12')), null);
    assert.equal(await late.page.evaluate(() => store.all('event').length), 1);
  });

  await t.test('an import queued before a stale save preserves the incoming revision', async () => {
    const revisions = await b.page.evaluate(async () => {
      await store.commit([{ kind: 'note', id: 'race', value: { id: 'race', text: 'Входящая версия' } }]);
      return (await store.nextUpload()).revisions;
    });
    const result = await a.page.evaluate(async revisions => {
      const importing = store.importPacket('test-race-packet', revisions);
      const saving = store.commit([{ kind: 'note', id: 'race', value: { id: 'race', text: 'Устаревшая правка' } }]);
      const [, saved] = await Promise.allSettled([importing, saving]);
      return { error: saved.reason?.message, current: store.get('note', 'race') };
    }, revisions);
    assert.match(result.error, /Запись уже обновилась/);
    assert.equal(result.current.text, 'Входящая версия');
    await b.page.evaluate(() => sync.run());
    await a.page.evaluate(() => sync.run());
    assert.deepEqual(await a.page.evaluate(() => store.conflicts()), []);
  });

  await t.test('lost upload response survives reopen without uploading another packet', async () => {
    await a.page.evaluate(() => store.commit([{ kind: 'event', id: 'again', value: { id: 'again' } }]));
    const count = writes.length;
    a.loseWriteResponse = true;
    await assert.rejects(a.page.evaluate(() => sync.run()), /Яндекс Диска/);
    await a.reloadStore();
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 1, downloaded: 1 });
    assert.equal(writes.length, count + 1);
    await b.page.evaluate(() => sync.run());
    assert.equal(await b.page.evaluate(() => store.get('event', 'again').id), 'again');
    assert.deepEqual(await b.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 0 });
  });

  await t.test('bad ciphertext is rejected while valid changes are applied', async () => {
    const disk = disks.get('test-disk-a');
    const original = [...disk].find(([name]) => name.startsWith('ld1-r-'));
    const corruptName = 'ld1-r-88888888-8888-4888-8888-888888888888.json';
    const corrupt = JSON.parse(original[1]);
    corrupt.data = (corrupt.data[0] === 'A' ? 'B' : 'A') + corrupt.data.slice(1);
    disk.set(corruptName, JSON.stringify(corrupt));
    await a.page.evaluate(() => store.commit([{ kind: 'event', id: 'healthy', value: { id: 'healthy' } }]));
    await assert.rejects(a.page.evaluate(() => sync.run()), /прочитать или проверить часть файлов синхронизации/);
    await assert.rejects(b.page.evaluate(() => sync.run()), /прочитать или проверить часть файлов синхронизации/);
    assert.equal(await b.page.evaluate(() => store.get('event', 'healthy').id), 'healthy');
    assert.deepEqual(await b.page.evaluate(() => store.conflicts()), []);
    disk.delete(corruptName);
  });

  await t.test('a native read rejection leaves the packet pending and allows exchange', async () => {
    const disk = disks.get('test-disk-a');
    await b.page.evaluate(async () => {
      await store.commit([{ kind: 'event', id: 'available', value: { id: 'available' } }]);
      await sync.run();
      await store.commit([{ kind: 'event', id: 'unreadable', value: { id: 'unreadable' } }]);
      await sync.run();
    });
    const unreadableName = [...disk.keys()].at(-1);
    a.unreadableFiles.add(unreadableName);
    await a.page.evaluate(() => store.commit([{ kind: 'event', id: 'outbound', value: { id: 'outbound' } }]));
    const before = writes.length;
    await assert.rejects(a.page.evaluate(() => sync.run()), /прочитать или проверить часть файлов синхронизации/);
    assert.equal(await a.page.evaluate(() => store.get('event', 'available')?.id), 'available');
    assert.equal(await a.page.evaluate(() => store.get('event', 'unreadable')), null);
    assert.equal((await a.page.evaluate(() => store.received())).includes(unreadableName), false);
    assert.equal(writes.length, before + 1);
    await b.page.evaluate(() => sync.run());
    assert.equal(await b.page.evaluate(() => store.get('event', 'outbound')?.id), 'outbound');
    a.unreadableFiles.delete(unreadableName);
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 1 });
    assert.equal(await a.page.evaluate(() => store.get('event', 'unreadable')?.id), 'unreadable');
  });

  await t.test('switching a bound profile cannot mix workspaces', async () => {
    const other = await profile();
    const otherKey = await other.page.evaluate(async () => {
      await sync.connect('test-disk-b');
      await sync.enable();
      return sync.recoveryKey();
    });
    await a.page.evaluate(() => sync.connect('test-disk-b'));
    await assert.rejects(a.page.evaluate(key => sync.restore(key), otherKey), /другому хранилищу/);
    await assert.rejects(a.page.evaluate(() => sync.run()), /Ключ не подходит/);
    assert.equal(disks.get('test-disk-b').size, 1);
    await a.page.evaluate(() => sync.disconnect());
    assert.deepEqual(await a.page.evaluate(() => sync.status()), { connected: false, enabled: false, pairPending: false });
    assert.deepEqual(await a.page.evaluate(() => sync.run()), { uploaded: 0, downloaded: 0 });
    await a.page.evaluate(async () => { await sync.connect('test-disk-a'); await sync.enable(); });
    assert.equal(await a.page.evaluate(() => store.get('event', 'healthy').id), 'healthy');
  });
});
