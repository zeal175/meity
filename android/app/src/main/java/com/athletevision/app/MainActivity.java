package com.athletevision.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {

    /** Native pose prototype (docs/native-pose.md): only debug builds with nativePose=true have this class. */
    private static final String NATIVE_POSE_PLUGIN = "com.athletevision.app.NativePosePlugin";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App-local plugins are registered before the bridge starts.
        registerPlugin(StationPlugin.class);
        try {
            registerPlugin(Class.forName(NATIVE_POSE_PLUGIN).asSubclass(Plugin.class));
        } catch (ClassNotFoundException ignored) {
            // Release build: the capture screen keeps the WebView pose path.
        }
        super.onCreate(savedInstanceState);
        // Camera, microphone and location prompts go to Capacitor one at a time (see StationChromeClient).
        // Still inside onCreate, so its activity-result launchers register before the activity starts.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setWebChromeClient(new StationChromeClient(bridge));
        }
    }
}
