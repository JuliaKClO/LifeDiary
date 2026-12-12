(async () => {
    let code = 11;
    const finish = result => chrome.webview.postMessage({ id: "smoke", op: "smoke.complete", args: { code: result } });
    const require = condition => {
        if (!condition) throw new Error("Smoke check failed");
    };
    const rejects = async promise => {
        try {
            await promise;
            return false;
        } catch {
            return true;
        }
    };

    try {
        const { installed, native } = await import("./bridge.js");
        const info = await native("info");
        require(installed && info.platform === "windows" && info.notifications === true);
        require(await native("notifications.request") === true);

        code = 12;
        require(isSecureContext && crypto.randomUUID());
        const hash = await crypto.subtle.digest("SHA-256", new Uint8Array([0]));
        require(new Uint8Array(hash)[0] === 110);

        code = 13;
        await new Promise((resolve, reject) => {
            const request = indexedDB.open("SmokeTest", 1);
            request.onerror = reject;
            request.onupgradeneeded = () => request.result.createObjectStore("test");
            request.onsuccess = () => {
                const db = request.result;
                const transaction = db.transaction("test", "readwrite");
                transaction.onabort = reject;
                transaction.oncomplete = () => {
                    db.close();
                    resolve();
                };
                const store = transaction.objectStore("test");
                store.put("ready", "status");
                const item = store.get("status");
                item.onsuccess = () => {
                    if (item.result !== "ready") transaction.abort();
                };
            };
        });

        code = 14;
        require(await native("vault.get", { key: "recovery" }) === null);
        require(await native("vault.set", { key: "recovery", value: "Проверка" }) === true);
        require(await native("vault.get", { key: "recovery" }) === "Проверка");
        require(await native("vault.set", { key: "recovery", value: null }) === true);
        require(await native("vault.get", { key: "recovery" }) === null);
        require(await rejects(native("vault.get", { key: "diskToken" })));

        code = 15;
        const reminder = { id: "smoke", title: "Проверка", at: Date.now() + 60000 };
        require(await native("notifications.replace", { items: [reminder, reminder] }) === 1);
        require(await native("notifications.replace", { items: [] }) === 0);

        code = 16;
        require(await native("disk.status") === false);
        require(await rejects(native("disk.read", { name: "../ld1-a.json" })));
        require(await rejects(native("disk.connect", { token: "smoke-synthetic" })));
        require(await rejects(native("disk.authorize", { clientId: "12345678901234567890123456789012" })));

        code = 17;
        const violation = new Promise(resolve => {
            document.addEventListener("securitypolicyviolation", event => {
                if (event.effectiveDirective === "connect-src") resolve(true);
            });
        });
        require(await rejects(fetch("https://smoke.invalid/blocked")));
        require(await Promise.race([violation, new Promise(resolve => setTimeout(() => resolve(false), 2000))]));

        code = 10;
        const deadline = Date.now() + 12000;
        while (!document.querySelector("#app main .layout") && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        require(document.querySelector("#app main .layout"));
        finish(0);
    } catch {
        finish(code);
    }
})();
