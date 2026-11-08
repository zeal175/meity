package com.athletevision.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App-local plugins are registered before the bridge starts.
        registerPlugin(StationPlugin.class);
        super.onCreate(savedInstanceState);
        // Camera, microphone and location prompts go to Capacitor one at a time (see StationChromeClient).
        // Still inside onCreate, so its activity-result launchers register before the activity starts.
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setWebChromeClient(new StationChromeClient(bridge));
        }
    }
}
