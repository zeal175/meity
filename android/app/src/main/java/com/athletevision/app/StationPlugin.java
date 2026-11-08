package com.athletevision.app;

import android.app.Activity;
import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.view.WindowManager;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The app's own native helpers, called from lib/native.ts.
 *
 * print: opens the system print sheet for the page on screen. The WebView lays it out with
 * the page's print CSS, so the report card comes out as a vector A4 PDF ("Save as PDF") with
 * Tamil shaped correctly, without any network.
 *
 * keepAwake: keeps the screen on while an attempt runs. Older Android WebViews have no Wake Lock
 * API, and a phone that sleeps mid-capture loses the attempt; the window flag works on every version.
 */
@CapacitorPlugin(name = "Station")
public class StationPlugin extends Plugin {

    @PluginMethod
    public void print(PluginCall call) {
        String name = call.getString("name", "AthleteVision report");
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                PrintManager manager = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                if (manager == null) {
                    call.reject("Printing is not available on this phone.");
                    return;
                }
                WebView webView = getBridge().getWebView();
                String jobName = jobName(name);
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(jobName);
                PrintAttributes attributes = new PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                    .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                    .build();
                manager.print(jobName, adapter, attributes);
                JSObject result = new JSObject();
                result.put("completed", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Printing failed: " + error.getMessage());
            }
        });
    }

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (on) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
            call.resolve();
        });
    }

    /** The job name becomes the PDF file name: keep it short and free of path characters. */
    private static String jobName(String name) {
        String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (clean.isEmpty()) clean = "AthleteVision report";
        return clean.length() > 80 ? clean.substring(0, 80).trim() : clean;
    }
}
