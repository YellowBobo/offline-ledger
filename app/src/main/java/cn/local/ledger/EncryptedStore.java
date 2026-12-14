package cn.local.ledger;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class EncryptedStore {
    private static final Object LOCK = new Object();
    private static final int MAX_BYTES = 5 * 1024 * 1024;
    private static final String AES_ALIAS = "offline_ledger_aes_v1";
    private static final String MAC_ALIAS = "offline_ledger_hmac_v1";
    private static final byte[] MAGIC = new byte[] { 76, 71, 82, 49 };
    private final AtomicFile file;

    EncryptedStore(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "ledger.aesgcm"));
    }
    private static SecretKey key(String alias, boolean mac) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(alias)) return (SecretKey) store.getKey(alias, null);
        KeyGenerator generator = KeyGenerator.getInstance(mac ? KeyProperties.KEY_ALGORITHM_HMAC_SHA256 : KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(alias, mac ? KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY : KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT);
        if (mac) builder.setDigests(KeyProperties.DIGEST_SHA256);
        else builder.setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256);
        builder.setUserAuthenticationRequired(false);
        generator.init(builder.build());
        return generator.generateKey();
    }
    private JSONObject readUnlocked() throws Exception {
        if (!file.getBaseFile().exists() && !new File(file.getBaseFile().getPath() + ".bak").exists()) return null;
        byte[] bytes;
        try (FileInputStream input = file.openRead(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096]; int n;
            while ((n = input.read(buffer)) != -1) { if (output.size() + n > MAX_BYTES + 128) throw new Exception("size"); output.write(buffer, 0, n); }
            bytes = output.toByteArray();
        }
        if (bytes.length < 32 || !Arrays.equals(MAGIC, Arrays.copyOfRange(bytes, 0, 4))) throw new Exception("format");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(AES_ALIAS, false), new GCMParameterSpec(128, Arrays.copyOfRange(bytes, 4, 16)));
        cipher.updateAAD(MAGIC);
        byte[] plain = cipher.doFinal(Arrays.copyOfRange(bytes, 16, bytes.length));
        try {
            JSONObject state = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            if (state.getInt("version") != 1 || state.getInt("revision") < 0 || state.optJSONArray("transactions") == null || state.optJSONArray("trips") == null) throw new Exception("schema");
            return state;
        } finally { Arrays.fill(plain, (byte) 0); }
    }
    String load() {
        synchronized (LOCK) {
            try { return new JSONObject().put("ok", true).put("state", readUnlocked()).toString(); }
            catch (Exception error) { return failure("加密账本无法读取或密钥不可用；未重置、未覆盖原数据"); }
        }
    }
    String save(String json, int expectedRevision) {
        synchronized (LOCK) {
            FileOutputStream output = null;
            byte[] plain = null;
            try {
                if (json == null || json.length() > MAX_BYTES) return failure("账本超过本版容量限制，本次未保存");
                JSONObject current = readUnlocked();
                int revision = current == null ? 0 : current.getInt("revision");
                if (revision != expectedRevision) return new JSONObject().put("ok", false).put("conflict", true).toString();
                JSONObject next = new JSONObject(json);
                if (next.getInt("version") != 1 || next.getInt("revision") != expectedRevision || next.optJSONArray("transactions") == null || next.optJSONArray("trips") == null || next.optJSONArray("audit") == null || next.optJSONArray("rules") == null) return failure("账本格式无效，本次未保存");
                next.put("revision", revision + 1);
                plain = next.toString().getBytes(StandardCharsets.UTF_8);
                if (plain.length > MAX_BYTES) return failure("账本超过本版容量限制，本次未保存");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key(AES_ALIAS, false));
                cipher.updateAAD(MAGIC);
                byte[] iv = cipher.getIV();
                if (iv.length != 12) return failure("加密参数不支持，本次未保存");
                byte[] encrypted = cipher.doFinal(plain);
                output = file.startWrite();
                output.write(MAGIC); output.write(iv); output.write(encrypted);
                file.finishWrite(output); output = null;
                return new JSONObject().put("ok", true).put("revision", revision + 1).toString();
            } catch (Exception error) {
                if (output != null) file.failWrite(output);
                return failure("加密或写入失败，本次未保存；原账本未被有意清空");
            } finally { if (plain != null) Arrays.fill(plain, (byte) 0); }
        }
    }
    String fingerprint(String value) {
        synchronized (LOCK) {
            try {
                Mac mac = Mac.getInstance("HmacSHA256"); mac.init(key(MAC_ALIAS, true));
                return Base64.encodeToString(mac.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            } catch (Exception error) { throw new IllegalStateException("本地去重密钥不可用"); }
        }
    }
    static String failure(String message) {
        try { return new JSONObject().put("ok", false).put("error", message).toString(); }
        catch (Exception ignored) { return "{\"ok\":false,\"error\":\"local failure\"}"; }
    }
}
