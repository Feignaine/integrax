package id.integrax.app;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Buka kunci aplikasi dengan sidik jari / wajah (BiometricPrompt). PIN tetap jadi cadangan di halaman. */
@CapacitorPlugin(name = "Biometric")
public class BiometricPlugin extends Plugin {

    private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_WEAK;

    @PluginMethod
    public void available(PluginCall call) {
        int s = BiometricManager.from(getContext()).canAuthenticate(AUTH);
        JSObject r = new JSObject();
        r.put("available", s == BiometricManager.BIOMETRIC_SUCCESS);
        r.put("enrolled", s != BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED);
        call.resolve(r);
    }

    @PluginMethod
    public void verify(PluginCall call) {
        FragmentActivity act = getActivity();
        if (act == null) { call.reject("no-activity"); return; }
        String reason = call.getString("reason", "Buka Integrax");
        act.runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    JSObject r = new JSObject();
                    r.put("ok", true);
                    call.resolve(r);
                }

                @Override
                public void onAuthenticationError(int code, CharSequence msg) {
                    JSObject r = new JSObject();
                    r.put("ok", false);
                    r.put("error", String.valueOf(msg));
                    call.resolve(r);
                }
                // onAuthenticationFailed: sidik jari tidak cocok, prompt tetap terbuka untuk mencoba lagi
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(reason)
                .setSubtitle("Pakai sidik jari atau wajah")
                .setNegativeButtonText("Pakai PIN")
                .setAllowedAuthenticators(AUTH)
                .build();
            prompt.authenticate(info);
        });
    }
}
