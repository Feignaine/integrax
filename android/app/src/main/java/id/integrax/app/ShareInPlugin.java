package id.integrax.app;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Menerima teks dari menu "Bagikan" aplikasi lain (SMS, Gmail, m-banking) lalu meneruskannya ke halaman
 * "Notif Bank". Hanya teks biasa yang diterima; tidak ada izin tambahan yang diminta.
 */
@CapacitorPlugin(name = "ShareIn")
public class ShareInPlugin extends Plugin {

    private static final int MAX_LEN = 20000;
    private static ShareInPlugin instance;
    private static String pendingText;
    private static String pendingSubject;

    @Override
    public void load() {
        instance = this;
    }

    static void capture(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence cs = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (cs == null || cs.length() == 0) return;
        String text = cs.toString();
        if (text.length() > MAX_LEN) text = text.substring(0, MAX_LEN);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        intent.setAction(Intent.ACTION_MAIN);   // tandai sudah diproses (rotasi layar tidak memicu ulang)

        if (instance != null) {
            JSObject d = new JSObject();
            d.put("text", text);
            d.put("subject", subject == null ? "" : subject);
            instance.notifyListeners("shared", d, true);   // disimpan sampai halaman siap mendengarkan
        } else {
            pendingText = text;
            pendingSubject = subject;
        }
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject r = new JSObject();
        if (pendingText != null) {
            r.put("text", pendingText);
            r.put("subject", pendingSubject == null ? "" : pendingSubject);
        }
        pendingText = null;
        pendingSubject = null;
        call.resolve(r);
    }
}
