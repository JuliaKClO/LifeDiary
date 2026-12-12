import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { MessageChannel } from 'node:worker_threads';

const source = await readFile(new URL('../assets/native-bridge.js', import.meta.url), 'utf8');

test('Android bootstrap queues the first calls and delivers replies after port transfer', { timeout: 3000 }, async () => {
    let connect;
    const listeners = {
        addEventListener(type, handler) {
            assert.equal(type, 'message');
            connect = handler;
        },
        removeEventListener(type, handler) {
            assert.equal(type, 'message');
            assert.equal(handler, connect);
            connect = undefined;
        },
    };
    const page = runInNewContext(source + '\nglobalThis', listeners);
    const request = JSON.stringify({ id: 'startup', op: 'info', args: {} });
    page.LifeHost.postMessage(request);

    connect({ source: {}, data: 'life-diary-native-v1', ports: [{}] });
    connect({ source: null, data: 'wrong-protocol', ports: [{}] });
    assert.equal(typeof connect, 'function');

    const { port1: host, port2: view } = new MessageChannel();
    try {
        const requestEvent = once(host, 'message');
        connect({ source: null, data: 'life-diary-native-v1', ports: [view] });
        assert.equal(connect, undefined);
        assert.deepEqual(await requestEvent, [request]);

        const answer = { id: 'startup', ok: true, value: { platform: 'android' } };
        const replyEvent = new Promise((resolve) => { page.onLifeMessage = resolve; });
        host.postMessage(JSON.stringify(answer));
        assert.equal(JSON.stringify(await replyEvent), JSON.stringify(answer));

        const nextEvent = once(host, 'message');
        page.LifeHost.postMessage('next');
        assert.deepEqual(await nextEvent, ['next']);
    } finally {
        host.close();
        view.close();
    }
});
