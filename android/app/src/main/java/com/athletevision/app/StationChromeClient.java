package com.athletevision.app;

import android.net.Uri;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.Logger;
import java.util.ArrayDeque;
import java.util.ArrayList;

/**
 * Hands the web layer's permission prompts to Capacitor one at a time.
 *
 * Capacitor's chrome client keeps a single listener for camera, microphone and location prompts, and
 * Android shows one permission dialog at a time. When two prompts overlap (opening the camera also asks
 * for a location tag), the second replaces the first one's listener, and the answer to the dialog on
 * screen is delivered to the wrong request a second time. That throws "Either grant() or deny() has been
 * already called" and closes the app on the first camera open. Queueing the prompts keeps each answer
 * with its own request; the wrappers also ignore a repeated answer instead of crashing.
 *
 * Everything here runs on the main thread: WebChromeClient callbacks and activity results both do.
 */
public class StationChromeClient extends BridgeWebChromeClient {

    private static final String TAG = "StationChromeClient";

    private final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    /** Camera and microphone requests that have not reached Capacitor yet. */
    private final ArrayList<OnceRequest> waiting = new ArrayList<>();
    private boolean busy = false;

    public StationChromeClient(Bridge bridge) {
        super(bridge);
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        final OnceRequest once = new OnceRequest(request, this::next);
        waiting.add(once);
        enqueue(() -> {
            waiting.remove(once);
            if (once.canceled) {
                next();
            } else {
                StationChromeClient.super.onPermissionRequest(once);
            }
        });
    }

    @Override
    public void onPermissionRequestCanceled(PermissionRequest request) {
        // A request still waiting is skipped. One already on screen keeps its dialog; its answer still
        // moves the queue on, and the wrapper absorbs the error from answering a canceled request.
        for (OnceRequest once : waiting) {
            if (once.inner == request) once.canceled = true;
        }
        super.onPermissionRequestCanceled(request);
    }

    @Override
    public void onGeolocationPermissionsShowPrompt(final String origin, final GeolocationPermissions.Callback callback) {
        final OnceCallback once = new OnceCallback(callback, this::next);
        enqueue(() -> StationChromeClient.super.onGeolocationPermissionsShowPrompt(origin, once));
    }

    private void enqueue(Runnable prompt) {
        queue.add(prompt);
        if (!busy) next();
    }

    /** Starts the next waiting prompt. Runs when the current prompt has its answer. */
    private void next() {
        Runnable prompt = queue.poll();
        busy = prompt != null;
        if (prompt != null) prompt.run();
    }

    /** A WebView permission request that takes one answer and reports it. */
    private static final class OnceRequest extends PermissionRequest {

        final PermissionRequest inner;
        private final Runnable onAnswer;
        private boolean answered = false;
        boolean canceled = false;

        OnceRequest(PermissionRequest inner, Runnable onAnswer) {
            this.inner = inner;
            this.onAnswer = onAnswer;
        }

        @Override
        public Uri getOrigin() {
            return inner.getOrigin();
        }

        @Override
        public String[] getResources() {
            return inner.getResources();
        }

        @Override
        public void grant(String[] resources) {
            if (answered) return;
            answered = true;
            try {
                inner.grant(resources);
            } catch (IllegalStateException e) {
                Logger.warn(TAG, "permission request already answered or canceled: " + e.getMessage());
            } finally {
                onAnswer.run();
            }
        }

        @Override
        public void deny() {
            if (answered) return;
            answered = true;
            try {
                inner.deny();
            } catch (IllegalStateException e) {
                Logger.warn(TAG, "permission request already answered or canceled: " + e.getMessage());
            } finally {
                onAnswer.run();
            }
        }
    }

    /** A location prompt callback that takes one answer and reports it. */
    private static final class OnceCallback implements GeolocationPermissions.Callback {

        private final GeolocationPermissions.Callback inner;
        private final Runnable onAnswer;
        private boolean answered = false;

        OnceCallback(GeolocationPermissions.Callback inner, Runnable onAnswer) {
            this.inner = inner;
            this.onAnswer = onAnswer;
        }

        @Override
        public void invoke(String origin, boolean allow, boolean retain) {
            if (answered) return;
            answered = true;
            try {
                inner.invoke(origin, allow, retain);
            } finally {
                onAnswer.run();
            }
        }
    }
}
