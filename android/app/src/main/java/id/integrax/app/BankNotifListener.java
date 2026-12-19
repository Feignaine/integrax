package id.integrax.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Mencatat notifikasi transaksi dari aplikasi bank / e-wallet dan SMS bank (hanya yang berisi "Rp"/"IDR").
 * Notifikasi aplikasi lain (chat, media sosial, dll.) diabaikan dan tidak pernah disimpan.
 * Antrean disimpan di HP saja, lalu diubah jadi transaksi saat Integrax dibuka.
 */
public class BankNotifListener extends NotificationListenerService {

    static final String PREFS = "integrax_notif";
    static final String KEY = "queue";
    static final int MAX = 300;
    static final Object LOCK = new Object();

    private static final Pattern MONEY = Pattern.compile("(?i)(rp\\.?|idr)\\s?\\d");
    private static final Set<String> SMS_APPS = new HashSet<>(Arrays.asList(
        "com.google.android.apps.messaging", "com.android.mms", "com.samsung.android.messaging",
        "com.android.messaging", "com.oneplus.mms", "com.coloros.mms"));

    // bagian nama paket -> nama bank / e-wallet (dibaca parser Integrax dari teks)
    private static final String[][] EXACT = {
        {"bca", "BCA"}, {"bri", "BRI"}, {"bni", "BNI"}, {"bsm", "BSI"}, {"bsi", "BSI"}, {"ovo", "OVO"}, {"dana", "DANA"},
        {"jago", "Bank Jago"}, {"btpn", "Jenius"}, {"bmri", "Mandiri"}, {"uob", "UOB"}, {"dbs", "DBS"}, {"ocbc", "OCBC"},
        {"bjb", "bjb"}, {"btn", "BTN"}, {"octo", "CIMB"}, {"krom", "Krom"}, {"bnc", "neobank"},
    };
    private static final String[][] CONTAINS = {
        {"bcadigital", "blu"}, {"mandiri", "Mandiri"}, {"livin", "Mandiri"}, {"wondr", "BNI"}, {"brimo", "BRI"},
        {"cimbniaga", "CIMB"}, {"permata", "Permata"}, {"danamon", "Danamon"}, {"maybank", "Maybank"}, {"panin", "Panin"},
        {"seabank", "SeaBank"}, {"bankbkemobile", "SeaBank"}, {"gojek", "GoPay"}, {"gopay", "GoPay"}, {"shopee", "ShopeePay"},
        {"linkaja", "LinkAja"}, {"mwallet", "LinkAja"}, {"superbank", "Superbank"}, {"alloapp", "Allo Bank"}, {"allobank", "Allo Bank"},
        {"jenius", "Jenius"}, {"digibank", "DBS"}, {"jakone", "Bank DKI"}, {"bankdki", "Bank DKI"}, {"muamalat", "Muamalat"},
        {"bankraya", "Bank Raya"}, {"linebank", "LINE Bank"}, {"tmrw", "TMRW"}, {"neobank", "neobank"},
        {"astrapay", "AstraPay"}, {"isaku", "i.saku"}, {"hibank", "hibank"}, {"aladin", "Aladin"}, {"motionbank", "Motion Bank"},
    };

    static String bankForPackage(String pkg) {
        String p = pkg.toLowerCase(Locale.ROOT);
        for (String[] c : CONTAINS) if (p.contains(c[0])) return c[1];
        for (String seg : p.split("\\.")) for (String[] e : EXACT) if (seg.equals(e[0])) return e[1];
        return null;
    }

    private static String str(CharSequence cs) { return cs == null ? "" : cs.toString().trim(); }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) return;
            boolean sms = SMS_APPS.contains(pkg);
            String bank = sms ? "" : bankForPackage(pkg);
            if (!sms && bank == null) return;
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            Bundle e = n.extras;
            if (e == null) return;
            String title = str(e.getCharSequence(Notification.EXTRA_TITLE));
            CharSequence big = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            String text = str(big != null ? big : e.getCharSequence(Notification.EXTRA_TEXT));
            if (text.length() > 4000) text = text.substring(0, 4000);
            if (!MONEY.matcher(title + " " + text).find()) return;
            JSONObject o = new JSONObject();
            o.put("id", sha(pkg + "|" + title + "|" + text));
            o.put("pkg", pkg);
            o.put("app", bank);
            o.put("title", title);
            o.put("text", text);
            o.put("time", sbn.getPostTime());
            o.put("sms", sms);
            add(this, o);
        } catch (Exception ignored) {
            // notifikasi yang tidak bisa dibaca dilewati saja
        }
    }

    static void add(Context ctx, JSONObject item) throws Exception {
        synchronized (LOCK) {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray q = new JSONArray(sp.getString(KEY, "[]"));
            String id = item.getString("id");
            for (int i = 0; i < q.length(); i++) if (id.equals(q.getJSONObject(i).optString("id"))) return;   // notifikasi diperbarui
            q.put(item);
            JSONArray out = new JSONArray();
            for (int i = Math.max(0, q.length() - MAX); i < q.length(); i++) out.put(q.get(i));
            sp.edit().putString(KEY, out.toString()).apply();
        }
    }

    private static String sha(String s) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes("UTF-8"));
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < 12; i++) b.append(String.format("%02x", d[i]));
        return b.toString();
    }
}
