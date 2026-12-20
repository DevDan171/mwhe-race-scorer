package com.midwesthardenduro.station;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StationKeep")
public class StationKeepPlugin extends Plugin {
    private static volatile boolean recording = false;

    public static boolean isRecording() {
        return recording;
    }

    @PluginMethod
    public void start(PluginCall call) {
        recording = true;
        String title = call.getString("title", "MWHE Station is recording");
        String body = call.getString("body", "Punches stay on this phone.");
        Intent intent = new Intent(getContext(), StationForegroundService.class);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
        } catch (RuntimeException ignored) {
            // Android 12+ may disallow foreground service starts if briefly backgrounded.
        }
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> getActivity()
                .getWindow()
                .addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
        }
        askToIgnoreBatteryOptimizations();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        recording = false;
        getContext().stopService(new Intent(getContext(), StationForegroundService.class));
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> getActivity()
                .getWindow()
                .clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON));
        }
        call.resolve();
    }

    private void askToIgnoreBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        PowerManager manager = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        String pkg = getContext().getPackageName();
        if (manager != null && !manager.isIgnoringBatteryOptimizations(pkg)) {
            android.content.SharedPreferences prefs = getContext().getSharedPreferences("mwhe-station", 0);
            if (prefs.getBoolean("batteryPrompted", false)) return;
            prefs.edit().putBoolean("batteryPrompted", true).apply();
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + pkg));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(intent);
            } catch (RuntimeException ignored) {
                // Some OEM builds do not expose the battery optimization settings activity.
            }
        }
    }
}
