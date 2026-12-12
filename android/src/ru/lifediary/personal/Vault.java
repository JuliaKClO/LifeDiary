package ru.lifediary.personal;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class Vault {
    static final String DISK_TOKEN = "diskToken";
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALIAS = "life-diary-vault-v1";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final Object LOCK = new Object();
    private final SharedPreferences storage;

    Vault(Context context) {
        storage = context.getSharedPreferences("private-vault", Context.MODE_PRIVATE);
    }

    Object access(String operation, JSONObject args) throws Exception {
        String name = MainActivity.requireString(args, "key");
        if (!"recovery".equals(name) && !"pendingPair".equals(name)) throw new JSONException("Invalid key");
        if ("vault.get".equals(operation)) return get(name);
        Object value = args.get("value");
        if (!(value instanceof String) && value != JSONObject.NULL) throw new JSONException("Invalid value");
        if (value instanceof String && ((String) value).length() > 65536) throw new JSONException("Value too long");
        set(name, value == JSONObject.NULL ? null : (String) value);
        return true;
    }

    boolean contains(String name) {
        return storage.contains(name);
    }

    String get(String name) throws Exception {
        synchronized (LOCK) {
            String sealed = storage.getString(name, null);
            if (sealed == null) return null;
            byte[] data = Base64.decode(sealed, Base64.NO_WRAP);
            if (data.length < IV_BYTES + TAG_BITS / Byte.SIZE) throw new IOException("Invalid vault data");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(TAG_BITS, data, 0, IV_BYTES));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(data, IV_BYTES, data.length - IV_BYTES), StandardCharsets.UTF_8);
        }
    }

    void set(String name, String value) throws Exception {
        synchronized (LOCK) {
            SharedPreferences.Editor edit = storage.edit();
            if (value == null) {
                edit.remove(name);
            } else {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key(true));
                cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
                byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                byte[] iv = cipher.getIV();
                if (iv.length != IV_BYTES) throw new IOException("Invalid initialization vector");
                byte[] data = Arrays.copyOf(iv, iv.length + encrypted.length);
                System.arraycopy(encrypted, 0, data, iv.length, encrypted.length);
                edit.putString(name, Base64.encodeToString(data, Base64.NO_WRAP));
            }
            if (!edit.commit()) throw new IOException("Unable to persist vault");
        }
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        if (!create) throw new IOException("Vault key unavailable");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return generator.generateKey();
    }
}
