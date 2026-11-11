package com.athletevision.app;

import android.graphics.Bitmap;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONException;

/**
 * The same frame difference as lib/vision/motion.ts: a small grey grid, a threshold, a 3×3 majority
 * pass, then 4-connected blobs. The capture screen asks for a 224-wide grid and a threshold of 20.
 */
final class NativeMotion {

    private final int sampleWidth;
    private final int threshold;
    private byte[] prev;
    private int gw;
    private int gh;

    NativeMotion(int sampleWidth, int threshold) {
        this.sampleWidth = sampleWidth;
        this.threshold = threshold;
    }

    void reset() {
        prev = null;
    }

    /** Full-frame sample. The first call returns empty blobs, matching MotionSensor. */
    JSObject sample(Bitmap frame, int minBlobArea) throws JSONException {
        int w = frame.getWidth();
        int h = frame.getHeight();
        int gridW = Math.max(16, Math.min(sampleWidth, w));
        int gridH = Math.max(12, Math.round((h / (float) w) * gridW));
        if (prev == null || gridW != gw || gridH != gh) {
            gw = gridW;
            gh = gridH;
            prev = null;
        }
        int[] pixels = new int[w * h];
        frame.getPixels(pixels, 0, w, 0, 0, w, h);
        byte[] grey = new byte[gw * gh];
        for (int y = 0; y < gh; y++) {
            int sy = Math.min(h - 1, (int) ((y + 0.5f) * h / gh));
            for (int x = 0; x < gw; x++) {
                int sx = Math.min(w - 1, (int) ((x + 0.5f) * w / gw));
                grey[y * gw + x] = luma(pixels[sy * w + sx]);
            }
        }
        byte[] previous = prev;
        prev = Arrays.copyOf(grey, grey.length);
        double sx = w / (double) gw;
        double sy = h / (double) gh;
        JSObject out = new JSObject();
        out.put("gw", gw);
        out.put("gh", gh);
        out.put("sx", sx);
        out.put("sy", sy);
        JSArray blobs = new JSArray();
        if (previous == null || previous.length != grey.length) {
            out.put("energy", 0);
            out.put("blobs", blobs);
            return out;
        }
        byte[] raw = new byte[grey.length];
        for (int i = 0; i < grey.length; i++) {
            int d = (grey[i] & 0xff) - (previous[i] & 0xff);
            raw[i] = (byte) (d > threshold || d < -threshold ? 1 : 0);
        }
        byte[] clean = new byte[grey.length];
        int changed = 0;
        for (int y = 1; y < gh - 1; y++) {
            for (int x = 1; x < gw - 1; x++) {
                int i = y * gw + x;
                int n =
                    raw[i - gw - 1] + raw[i - gw] + raw[i - gw + 1] +
                    raw[i - 1] + raw[i] + raw[i + 1] +
                    raw[i + gw - 1] + raw[i + gw] + raw[i + gw + 1];
                if (n >= 4) {
                    clean[i] = 1;
                    changed++;
                }
            }
        }
        for (GridBlob blob : label(clean, gw, gh, minBlobArea)) {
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
        out.put("energy", changed / (double) (gw * gh));
        out.put("blobs", blobs);
        return out;
    }

    private static byte luma(int pixel) {
        int r = (pixel >> 16) & 0xff;
        int g = (pixel >> 8) & 0xff;
        int b = pixel & 0xff;
        return (byte) ((r * 77 + g * 150 + b * 29) >> 8);
    }

    private static List<GridBlob> label(byte[] mask, int w, int h, int minArea) {
        int[] labels = new int[mask.length];
        int[] stack = new int[mask.length];
        List<GridBlob> blobs = new ArrayList<>();
        int next = 1;
        for (int start = 0; start < mask.length; start++) {
            if (mask[start] == 0 || labels[start] != 0) continue;
            int id = next++;
            labels[start] = id;
            int top = 0;
            stack[top++] = start;
            int x0 = w;
            int y0 = h;
            int x1 = 0;
            int y1 = 0;
            int sumX = 0;
            int sumY = 0;
            int area = 0;
            int[] members = new int[mask.length];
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
                if (x > 0 && mask[i - 1] != 0 && labels[i - 1] == 0) {
                    labels[i - 1] = id;
                    stack[top++] = i - 1;
                }
                if (x < w - 1 && mask[i + 1] != 0 && labels[i + 1] == 0) {
                    labels[i + 1] = id;
                    stack[top++] = i + 1;
                }
                if (y > 0 && mask[i - w] != 0 && labels[i - w] == 0) {
                    labels[i - w] = id;
                    stack[top++] = i - w;
                }
                if (y < h - 1 && mask[i + w] != 0 && labels[i + w] == 0) {
                    labels[i + w] = id;
                    stack[top++] = i + w;
                }
            }
            if (area < minArea) continue;
            double cut = y0 + (y1 - y0) * 0.55;
            int tx = 0;
            int tn = 0;
            for (int m = 0; m < memberCount; m++) {
                int i = members[m];
                int y = i / w;
                if (y <= cut) {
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
        if (blobs.size() > 12) return blobs.subList(0, 12);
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
