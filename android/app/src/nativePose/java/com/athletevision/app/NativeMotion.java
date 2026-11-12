package com.athletevision.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;

/**
 * The same frame difference as lib/vision/motion.ts: a small grey grid, a threshold, a 3×3 majority
 * pass, then 4-connected blobs. The capture screen asks for a 224-wide grid and a threshold of 20.
 *
 * The grid is drawn with bilinear filtering, as the canvas in MotionSensor draws it, rather than
 * picked pixel by pixel, so sensor noise averages out the same way on both paths. Worker thread
 * only; the buffers are reused from frame to frame.
 */
final class NativeMotion {

    private final int sampleWidth;
    private final int threshold;
    private final int maxBlobs;
    private final Paint filter = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final Rect to = new Rect();
    private Bitmap small;
    private Canvas canvas;
    private int[] pixels;
    private byte[] grey;
    private byte[] prev;
    private byte[] raw;
    private byte[] clean;
    private int[] labels;
    private int[] stack;
    private int[] members;
    private boolean hasPrev = false;
    private int gw;
    private int gh;

    NativeMotion(int sampleWidth, int threshold, int maxBlobs) {
        this.sampleWidth = sampleWidth;
        this.threshold = threshold;
        this.maxBlobs = maxBlobs;
    }

    void reset() {
        hasPrev = false;
    }

    /** Full-frame sample. The first call returns empty blobs, matching MotionSensor. */
    JSObject sample(Bitmap frame, int minBlobArea) throws JSONException {
        int w = frame.getWidth();
        int h = frame.getHeight();
        int gridW = Math.max(16, Math.min(sampleWidth, w));
        int gridH = Math.max(12, (int) Math.round((h / (double) w) * gridW));
        if (small == null || gridW != gw || gridH != gh) {
            gw = gridW;
            gh = gridH;
            if (small != null) small.recycle();
            small = Bitmap.createBitmap(gw, gh, Bitmap.Config.ARGB_8888);
            canvas = new Canvas(small);
            int n = gw * gh;
            pixels = new int[n];
            grey = new byte[n];
            prev = new byte[n];
            raw = new byte[n];
            clean = new byte[n];
            labels = new int[n];
            stack = new int[n];
            members = new int[n];
            hasPrev = false;
        }
        to.set(0, 0, gw, gh);
        canvas.drawBitmap(frame, null, to, filter);
        small.getPixels(pixels, 0, gw, 0, 0, gw, gh);
        int n = gw * gh;
        for (int i = 0; i < n; i++) {
            int p = pixels[i];
            grey[i] = (byte) ((((p >> 16) & 0xff) * 77 + ((p >> 8) & 0xff) * 150 + (p & 0xff) * 29) >> 8);
        }
        double sx = w / (double) gw;
        double sy = h / (double) gh;
        JSObject out = new JSObject();
        out.put("gw", gw);
        out.put("gh", gh);
        out.put("sx", sx);
        out.put("sy", sy);
        JSArray blobs = new JSArray();
        if (!hasPrev) {
            System.arraycopy(grey, 0, prev, 0, n);
            hasPrev = true;
            out.put("energy", 0);
            out.put("blobs", blobs);
            return out;
        }
        for (int i = 0; i < n; i++) {
            int d = (grey[i] & 0xff) - (prev[i] & 0xff);
            raw[i] = (byte) (d > threshold || d < -threshold ? 1 : 0);
        }
        System.arraycopy(grey, 0, prev, 0, n);
        java.util.Arrays.fill(clean, (byte) 0);
        int changed = 0;
        for (int y = 1; y < gh - 1; y++) {
            for (int x = 1; x < gw - 1; x++) {
                int i = y * gw + x;
                int count =
                    raw[i - gw - 1] + raw[i - gw] + raw[i - gw + 1] +
                    raw[i - 1] + raw[i] + raw[i + 1] +
                    raw[i + gw - 1] + raw[i + gw] + raw[i + gw + 1];
                if (count >= 4) {
                    clean[i] = 1;
                    changed++;
                }
            }
        }
        List<GridBlob> found = label(minBlobArea);
        for (int b = 0; b < found.size() && b < maxBlobs; b++) {
            GridBlob blob = found.get(b);
            JSObject item = new JSObject();
            item.put("x0", blob.x0 * sx);
            item.put("y0", blob.y0 * sy);
            item.put("x1", (blob.x1 + 1) * sx);
            item.put("y1", (blob.y1 + 1) * sy);
            item.put("cx", (blob.cx + 0.5) * sx);
            item.put("cy", (blob.cy + 0.5) * sy);
            item.put("area", blob.area);
            item.put("torsoX", (blob.torsoX + 0.5) * sx);
            blobs.put(item);
        }
        out.put("energy", changed / (double) n);
        out.put("blobs", blobs);
        return out;
    }

    /** 4-connected components of `clean` with a stack (no recursion). Largest first. */
    private List<GridBlob> label(int minArea) {
        int w = gw;
        int h = gh;
        java.util.Arrays.fill(labels, 0);
        List<GridBlob> blobs = new ArrayList<>();
        int next = 1;
        for (int start = 0; start < clean.length; start++) {
            if (clean[start] == 0 || labels[start] != 0) continue;
            int id = next++;
            labels[start] = id;
            int top = 0;
            stack[top++] = start;
            int x0 = w;
            int y0 = h;
            int x1 = 0;
            int y1 = 0;
            long sumX = 0;
            long sumY = 0;
            int area = 0;
            int memberCount = 0;
            while (top > 0) {
                int i = stack[--top];
                members[memberCount++] = i;
                int x = i % w;
                int y = i / w;
                area++;
                sumX += x;
                sumY += y;
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
                if (x > 0 && clean[i - 1] != 0 && labels[i - 1] == 0) {
                    labels[i - 1] = id;
                    stack[top++] = i - 1;
                }
                if (x < w - 1 && clean[i + 1] != 0 && labels[i + 1] == 0) {
                    labels[i + 1] = id;
                    stack[top++] = i + 1;
                }
                if (y > 0 && clean[i - w] != 0 && labels[i - w] == 0) {
                    labels[i - w] = id;
                    stack[top++] = i - w;
                }
                if (y < h - 1 && clean[i + w] != 0 && labels[i + w] == 0) {
                    labels[i + w] = id;
                    stack[top++] = i + w;
                }
            }
            if (area < minArea) continue;
            double cut = y0 + (y1 - y0) * 0.55;
            long tx = 0;
            int tn = 0;
            for (int m = 0; m < memberCount; m++) {
                int i = members[m];
                if (i / w <= cut) {
                    tx += i % w;
                    tn++;
                }
            }
            GridBlob blob = new GridBlob();
            blob.x0 = x0;
            blob.y0 = y0;
            blob.x1 = x1;
            blob.y1 = y1;
            blob.cx = sumX / (double) area;
            blob.cy = sumY / (double) area;
            blob.area = area;
            blob.torsoX = tn > 0 ? tx / (double) tn : blob.cx;
            blobs.add(blob);
        }
        blobs.sort((a, b) -> Integer.compare(b.area, a.area));
        return blobs;
    }

    private static final class GridBlob {
        int x0;
        int y0;
        int x1;
        int y1;
        double cx;
        double cy;
        int area;
        double torsoX;
    }
}
