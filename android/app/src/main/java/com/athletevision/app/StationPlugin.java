package com.athletevision.app;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * The app's own native helpers, called from lib/native.ts.
 *
 * print: opens the system print sheet for the page on screen. The WebView lays it out with
 * the page's print CSS, so the report card comes out as a vector A4 PDF ("Save as PDF") with
 * Hindi shaped correctly, without any network.
 *
 * keepAwake: keeps the screen on while an attempt runs. Older Android WebViews have no Wake Lock
 * API, and a phone that sleeps mid-capture loses the attempt; the window flag works on every version.
 *
 * prepareVoice, speak: the spoken ready, go and stop. Android's WebView has no speechSynthesis.
 * Only voices installed on the phone are used, so no text leaves it.
 *
 * captureKeys, handleKey: while the capture screen is ready, a volume key, the camera key or a
 * Bluetooth remote starts the attempt.
 *
 * deviceHealth: how hot the phone is and how much battery is left.
 *
 * followPhone: while a camera test is open, the screen turns with the phone even when the
 * phone's rotation lock is on. The camera picture and the marks go with the screen, so with the
 * lock on a sideways test would keep asking for the phone to be turned. Off again, the app goes
 * back to what it asked for before (normally the phone's own setting).
 */
@CapacitorPlugin(name = "Station")
public class StationPlugin extends Plugin {

    private static final int SPEECH_OFF = 0;
    private static final int SPEECH_STARTING = 1;
    private static final int SPEECH_READY = 2;
    private static final int SPEECH_FAILED = 3;

    private TextToSpeech speech;
    private int speechState = SPEECH_OFF;
    private final List<PluginCall> waitingForSpeech = new ArrayList<>();
    private volatile boolean captureKeys;
    /** What the activity asked for before followPhone turned on; null while it is off. */
    private Integer orientationBefore;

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

    /** Starts the speech engine if needed and picks a voice for the app's language. */
    @PluginMethod
    public void prepareVoice(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (speechState == SPEECH_READY || speechState == SPEECH_FAILED) {
                answerVoice(call);
                return;
            }
            waitingForSpeech.add(call);
            if (speechState == SPEECH_STARTING) return;
            speechState = SPEECH_STARTING;
            speech = new TextToSpeech(getContext(), status -> getActivity().runOnUiThread(() -> {
                speechState = status == TextToSpeech.SUCCESS ? SPEECH_READY : SPEECH_FAILED;
                for (PluginCall waiting : waitingForSpeech) answerVoice(waiting);
                waitingForSpeech.clear();
            }));
        });
    }

    private void answerVoice(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", speechState == SPEECH_READY && chooseVoice(call.getString("lang", "en")));
        call.resolve(result);
    }

    /** The best voice installed on the phone for this language, Indian ones first. */
    private boolean chooseVoice(String language) {
        try {
            Set<Voice> voices = speech.getVoices();
            if (voices == null) return false;
            Voice best = null;
            for (Voice voice : voices) {
                if (!language.equals(voice.getLocale().getLanguage()) || voice.isNetworkConnectionRequired()) continue;
                Set<String> features = voice.getFeatures();
                if (features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                if (best == null || voiceScore(voice) > voiceScore(best)) best = voice;
            }
            return best != null && speech.setVoice(best) == TextToSpeech.SUCCESS;
        } catch (RuntimeException error) {
            // Some engines throw when asked for their voices.
            return false;
        }
    }

    private static int voiceScore(Voice voice) {
        return voice.getQuality() + ("IN".equals(voice.getLocale().getCountry()) ? 10_000 : 0);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        getActivity().runOnUiThread(() -> {
            if (speechState == SPEECH_READY && text != null && !text.isEmpty()) {
                speech.speak(text, TextToSpeech.QUEUE_FLUSH, null, "capture-prompt");
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void captureKeys(PluginCall call) {
        captureKeys = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** True when the key was used. Both press and release are used, or the volume would change. */
    boolean handleKey(KeyEvent event) {
        if (!captureKeys) return false;
        int code = event.getKeyCode();
        boolean used = code == KeyEvent.KEYCODE_VOLUME_UP
            || code == KeyEvent.KEYCODE_VOLUME_DOWN
            || code == KeyEvent.KEYCODE_CAMERA
            || code == KeyEvent.KEYCODE_ENTER
            || code == KeyEvent.KEYCODE_DPAD_CENTER
            || code == KeyEvent.KEYCODE_HEADSETHOOK
            || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
        if (!used) return false;
        if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            notifyListeners("captureKey", new JSObject());
        }
        return true;
    }

    @PluginMethod
    public void followPhone(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (on) {
                if (orientationBefore == null) orientationBefore = activity.getRequestedOrientation();
                // SENSOR turns with the phone whatever the rotation lock says, through the
                // positions the phone normally uses (on most phones not upside down).
                activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR);
            } else if (orientationBefore != null) {
                activity.setRequestedOrientation(orientationBefore);
                orientationBefore = null;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void deviceHealth(PluginCall call) {
        JSObject result = new JSObject();
        Context context = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (power != null) result.put("thermal", power.getCurrentThermalStatus());
        }
        BatteryManager battery = (BatteryManager) context.getSystemService(Context.BATTERY_SERVICE);
        if (battery != null) {
            int level = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            if (level > 0 && level <= 100) result.put("battery", level);
            result.put("charging", battery.isCharging());
        }
        call.resolve(result);
    }

    @Override
    protected void handleOnDestroy() {
        captureKeys = false;
        if (speech != null) {
            speech.stop();
            speech.shutdown();
            speech = null;
        }
        speechState = SPEECH_OFF;
    }

    /** The job name becomes the PDF file name: keep it short and free of path characters. */
    private static String jobName(String name) {
        String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (clean.isEmpty()) clean = "AthleteVision report";
        return clean.length() > 80 ? clean.substring(0, 80).trim() : clean;
    }
}
