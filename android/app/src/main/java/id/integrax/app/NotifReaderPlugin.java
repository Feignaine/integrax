package id.integrax.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;

/** Status izin baca notifikasi + antrean notifikasi bank untuk diproses halaman Integrax. */
@CapacitorPlugin(name = "NotifReader")
public class NotifReaderPlugin extends Plugin {

    private boolean enabled() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(BankNotifListener.PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("enabled", enabled());
        try { r.put("pending", new JSONArray(prefs().getString(BankNotifListener.KEY, "[]")).length()); }
        catch (Exception e) { r.put("pending", 0); }
        call.resolve(r);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i;
        if (Build.VERSION.SDK_INT >= 30) {
            i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS);
            i.putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                new ComponentName(getContext(), BankNotifListener.class).flattenToString());
        } else {
            i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); }
        catch (Exception e) {
            Intent all = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
            all.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(all);
        }
        call.resolve();
    }

    /** Info aplikasi: di Android 13+ aplikasi di luar Play Store perlu "Izinkan setelan terbatas" dulu. */
    @PluginMethod
    public void openAppInfo(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        synchronized (BankNotifListener.LOCK) {
            try {
                JSObject r = new JSObject();
                r.put("items", new JSArray(prefs().getString(BankNotifListener.KEY, "[]")));
                call.resolve(r);
            } catch (Exception e) { call.reject(e.getMessage()); }
        }
    }

    @PluginMethod
    public void ack(PluginCall call) {
        synchronized (BankNotifListener.LOCK) {
            try {
                Set<String> ids = new HashSet<>(call.getArray("ids", new JSArray()).<String>toList());
                JSONArray q = new JSONArray(prefs().getString(BankNotifListener.KEY, "[]"));
                JSONArray keep = new JSONArray();
                for (int i = 0; i < q.length(); i++) if (!ids.contains(q.getJSONObject(i).optString("id"))) keep.put(q.get(i));
                prefs().edit().putString(BankNotifListener.KEY, keep.toString()).apply();
                call.resolve();
            } catch (Exception e) { call.reject(e.getMessage()); }
        }
    }
}
